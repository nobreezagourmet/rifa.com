const asyncHandler = require('express-async-handler');
const mongoose = require('mongoose');
const crypto = require('crypto');
const Quota = require('../models/Quota');
const Raffle = require('../models/Raffle');
const User = require('../models/User');
const Order = require('../models/Order');
const xflowService = require('../services/xflowService');
const { reservationMs, closeOrder, releaseOrderQuotas, RESERVATION_MINUTES } = require('../services/reservationService');
const { assertCanOrder, MAX_QUOTAS_PER_ORDER } = require('../services/orderLimits');

const httpError = (status, message) => Object.assign(new Error(message), { status });

// Verifica a assinatura HMAC do webhook da XFLOW.
// ATENÇÃO: confirmar na documentação da XFLOW o algoritmo, o nome do header
// e exatamente quais bytes são assinados.
const verifyXflowSignature = (rawBody, signatureHeader, secret) => {
    if (!signatureHeader || !rawBody) return false;

    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const received = Buffer.from(String(signatureHeader));
    const expectedBuf = Buffer.from(expected);

    // timingSafeEqual lança erro se os tamanhos forem diferentes
    return received.length === expectedBuf.length && crypto.timingSafeEqual(received, expectedBuf);
};

// @desc    Cria um pedido: reserva as cotas, gera o PIX e salva o pedido
// @route   POST /api/payment/create-order
// @access  Private
const createOrder = asyncHandler(async (req, res) => {
    const { raffleId } = req.body;
    const quantity = Number(req.body.quantity);
    const userId = req.user._id;

    if (typeof raffleId !== 'string' || !mongoose.Types.ObjectId.isValid(raffleId)) {
        res.status(400);
        throw new Error('Rifa inválida');
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
        res.status(400);
        throw new Error('Quantidade de cotas inválida');
    }
    if (quantity > MAX_QUOTAS_PER_ORDER) {
        res.status(400);
        throw new Error(`O máximo por pedido é ${MAX_QUOTAS_PER_ORDER.toLocaleString('pt-BR')} cotas`);
    }

    const raffle = await Raffle.findById(raffleId);
    if (!raffle || !raffle.isActive || raffle.status !== 'active') {
        res.status(404);
        throw new Error('Rifa não encontrada ou não está disponível para compra');
    }

    // Limites por pedido e por conta (contra robôs que reservam e não pagam)
    try {
        await assertCanOrder({ userId, raffle, quantity });
    } catch (error) {
        if (error.status === 429) console.warn(`[pedido] limite atingido: usuário ${userId}, rifa ${raffle._id}, ${quantity} cota(s)`);
        res.status(error.status || 500);
        throw error;
    }

    // Um pedido em aberto por cliente em cada rifa: ao pedir de novo, o PIX
    // anterior (não pago) é cancelado e suas cotas voltam ao estoque.
    const previous = await Order.find({ userId, raffleId: raffle._id, status: 'pending' }).select('_id');
    for (const { _id } of previous) {
        await closeOrder(_id, 'cancelled');
    }

    // O valor é sempre calculado no servidor a partir do preço da rifa.
    const unitPrice = raffle.pricePerQuota;
    const amount = Math.round(unitPrice * quantity * 100) / 100;
    const orderId = new mongoose.Types.ObjectId();
    const expiresAt = new Date(Date.now() + reservationMs());

    // ---------- Etapa 1: reserva (só banco, transação curta) ----------
    // Com muita gente comprando ao mesmo tempo, o MongoDB recusa na hora uma das
    // compras que disputam a mesma cota (WriteConflict). Como esta etapa não
    // fala com o gateway, é seguro repetir: o cliente não vê erro à toa.
    let numbers;
    for (let attempt = 1; ; attempt += 1) {
        const session = await mongoose.startSession();
        try {
            session.startTransaction();

            // Sorteia os números entre os disponíveis (nunca em sequência)
            const availableQuotas = await Quota.aggregate([
                { $match: { raffleId: raffle._id, status: 'available' } },
                { $sample: { size: quantity } },
                { $project: { _id: 1, number: 1 } },
            ]).session(session);

            if (availableQuotas.length < quantity) {
                throw httpError(409, `Restam apenas ${availableQuotas.length} cotas disponíveis`);
            }

            const result = await Quota.updateMany(
                { _id: { $in: availableQuotas.map((q) => q._id) }, status: 'available' },
                { $set: { status: 'reserved', reservationTimestamp: new Date(), ownerId: userId } },
                { session }
            );
            if (result.modifiedCount !== quantity) {
                throw Object.assign(new Error('cotas mudaram durante a reserva'), { retry: true });
            }

            numbers = availableQuotas.map((q) => q.number).sort();
            // transactionId fica vazio até o gateway responder (etapa 2)
            await Order.create([{
                _id: orderId, userId, raffleId: raffle._id, quantity, unitPrice, amount,
                numbers, status: 'pending', transactionId: null, expiresAt,
            }], { session });

            await session.commitTransaction();
            break;
        } catch (error) {
            if (session.inTransaction()) await session.abortTransaction().catch(() => {});

            const transient = error.retry || error.code === 112
                || (typeof error.hasErrorLabel === 'function' && error.hasErrorLabel('TransientTransactionError'));
            if (transient && attempt < 5) {
                await new Promise((r) => setTimeout(r, 15 * attempt + Math.random() * 40));
                continue;
            }
            if (transient) {
                res.status(409);
                throw new Error('Muitas pessoas comprando ao mesmo tempo. Tente novamente em alguns segundos.');
            }
            if (error.code === 11000) {
                res.status(409);
                throw new Error('Você já tem um pedido sendo gerado para esta rifa. Aguarde alguns segundos.');
            }
            res.status(error.status || 500);
            throw error;
        } finally {
            await session.endSession();
        }
    }

    // ---------- Etapa 2: PIX (gateway chamado UMA única vez) ----------
    let pix;
    try {
        pix = await xflowService.generatePixPayment(amount, orderId.toString(), `Rifa: ${raffle.title} - ${quantity} cota(s)`);
    } catch (error) {
        // Sem PIX não existe pedido: as cotas voltam ao estoque na hora
        await closeOrder(orderId, 'cancelled').catch(() => {});
        res.status(error.status || 502);
        throw error;
    }

    await Order.updateOne({ _id: orderId, status: 'pending' }, { $set: { transactionId: String(pix.transactionId) } });

    res.status(200).json({
        success: true,
        orderId: orderId.toString(),
        pixQRCode: pix.pixQRCode,
        pixCopyPaste: pix.pixCopyPaste,
        transactionId: pix.transactionId,
        reservedQuotaNumbers: numbers,
        totalAmount: amount,
        expiresAt,
        reservationMinutes: RESERVATION_MINUTES,
    });
});

const PAID_STATUSES = new Set(['approved', 'paid', 'completed', 'confirmed', 'succeeded']);
const FAILED_STATUSES = new Set(['cancelled', 'canceled', 'refused', 'failed', 'expired', 'rejected']);

// Entrega as cotas de um pedido pago (idempotente e atômico).
// Se a reserva já tinha expirado, tenta os mesmos números; se algum foi
// vendido a outra pessoa, sorteia substitutos entre os disponíveis.
// Rifa já sorteada (ou excluída): NADA é entregue — vender números depois do
// resultado não faz sentido. O pedido fica pago com falta total (lista de reembolso).
const deliverOrder = async (orderId, transactionId) => {
    const session = await mongoose.startSession();
    let summary = null;
    try {
        await session.withTransaction(async () => {
            summary = null;
            const order = await Order.findById(orderId).session(session);
            if (!order) throw httpError(404, 'Pedido não encontrado');
            if (order.status === 'paid') {
                summary = { alreadyPaid: true, order };
                return;
            }

            const raffle = await Raffle.findById(order.raffleId).session(session);
            const raffleOpen = Boolean(raffle) && !['completed', 'cancelled'].includes(raffle.status);
            const base = { raffleId: order.raffleId };
            const sellTo = { $set: { status: 'sold', ownerId: order.userId }, $unset: { reservationTimestamp: 1 } };
            let delivered = 0;

            if (!raffleOpen) {
                // Solta qualquer reserva que ainda exista deste pedido
                await releaseOrderQuotas(order, session);
                console.error(`[webhook] pedido ${order._id} pago depois do sorteio/encerramento da rifa — reembolsar o cliente`);
            } else {
                // 1) Números ainda reservados para este cliente
                const reserved = await Quota.updateMany(
                    { ...base, number: { $in: order.numbers }, status: 'reserved', ownerId: order.userId },
                    sellTo,
                    { session }
                );
                delivered = reserved.modifiedCount;
            }

            // 2) Reserva expirou: os mesmos números, se ainda estiverem livres
            if (raffleOpen && delivered < order.quantity) {
                const same = await Quota.updateMany(
                    { ...base, number: { $in: order.numbers }, status: 'available' },
                    sellTo,
                    { session }
                );
                delivered += same.modifiedCount;
            }

            // 3) Alguns foram vendidos para outra pessoa: sorteia substitutos
            const replaced = [];
            const missing = order.quantity - delivered;
            if (missing > 0 && raffleOpen) {
                const pool = await Quota.aggregate([
                    { $match: { raffleId: order.raffleId, status: 'available' } },
                    { $sample: { size: missing } },
                    { $project: { _id: 1, number: 1 } },
                ]).session(session);
                if (pool.length) {
                    const extra = await Quota.updateMany(
                        { _id: { $in: pool.map((q) => q._id) }, status: 'available' },
                        sellTo,
                        { session }
                    );
                    if (extra.modifiedCount !== pool.length) {
                        throw httpError(409, 'Conflito ao entregar as cotas; o gateway deve reenviar o webhook');
                    }
                    delivered += extra.modifiedCount;
                    replaced.push(...pool.map((q) => q.number));
                }
            }

            order.status = 'paid';
            order.paidAt = new Date();
            if (!order.transactionId && transactionId) order.transactionId = transactionId;
            order.replacedNumbers = replaced.sort();
            order.shortfall = order.quantity - delivered;
            await order.save({ session });

            if (delivered > 0) {
                const value = Math.round(delivered * order.unitPrice * 100) / 100;
                const user = await User.findById(order.userId).session(session);
                const firstTimeInRaffle = Boolean(user)
                    && !user.participatedRaffles.some((p) => String(p.raffleId) === String(order.raffleId));
                if (user) await user.addRaffleParticipation(order.raffleId, delivered, value);
                await Raffle.updateOne(
                    { _id: order.raffleId },
                    { $inc: { totalRevenue: value, totalParticipants: firstTimeInRaffle ? 1 : 0 } },
                    { session }
                );
            }

            summary = { alreadyPaid: false, order, delivered, replaced };
        });
    } finally {
        await session.endSession();
    }
    return summary;
};

// @desc    Webhook de confirmação de pagamento
// @route   POST /api/payment/webhook
// @access  Public (protegido pela assinatura HMAC do gateway)
const handleWebhook = asyncHandler(async (req, res) => {
    const secret = process.env.XFLOW_WEBHOOK_SECRET;
    if (!secret) {
        console.error('[webhook] XFLOW_WEBHOOK_SECRET não configurado');
        res.status(500);
        throw new Error('Webhook não configurado');
    }

    // Camada extra (opcional): só aceita os IPs oficiais do gateway.
    // XFLOW_WEBHOOK_IPS=1.2.3.4,5.6.7.8 (pegar a lista na documentação da XFLOW)
    const allowedIps = (process.env.XFLOW_WEBHOOK_IPS || '').split(',').map((ip) => ip.trim()).filter(Boolean);
    const callerIp = String(req.ip || '').replace(/^::ffff:/, '');
    if (allowedIps.length && !allowedIps.includes(callerIp)) {
        console.warn(`[webhook] IP não autorizado: ${callerIp}`);
        res.status(403);
        throw new Error('Origem do webhook não autorizada');
    }

    const signature = req.headers['x-xflow-signature'];
    if (!verifyXflowSignature(req.rawBody, signature, secret)) {
        console.warn(`[webhook] assinatura inválida vinda de ${req.ip}`);
        res.status(403);
        throw new Error('Assinatura do webhook inválida');
    }

    const body = req.body || {};
    const transactionId = body.transactionId ?? body.transaction_id;
    const orderRef = body.orderId ?? body.order_id ?? body.customData?.orderId;
    const status = String(body.status || '').toLowerCase();

    if ((!transactionId && !orderRef) || !status) {
        res.status(400);
        throw new Error('Payload do webhook inválido');
    }

    // O pedido é localizado no NOSSO banco. Números e cliente nunca vêm do payload.
    let order = transactionId ? await Order.findOne({ transactionId: String(transactionId) }) : null;
    if (!order && typeof orderRef === 'string' && mongoose.Types.ObjectId.isValid(orderRef)) {
        order = await Order.findById(orderRef);
        if (order && order.transactionId && transactionId && order.transactionId !== String(transactionId)) {
            console.warn(`[webhook] transactionId ${transactionId} não confere com o pedido ${orderRef}`);
            res.status(409);
            throw new Error('Transação não confere com o pedido');
        }
    }
    if (!order) {
        console.warn(`[webhook] pedido não encontrado (transactionId=${transactionId}, orderId=${orderRef})`);
        res.status(404);
        throw new Error('Pedido não encontrado');
    }

    if (FAILED_STATUSES.has(status)) {
        await closeOrder(order._id, 'cancelled');
        return res.status(200).json({ success: true, message: `Pagamento ${status}: pedido cancelado` });
    }
    if (!PAID_STATUSES.has(status)) {
        return res.status(200).json({ success: true, message: `Status recebido: ${status}` });
    }

    // Se o gateway informar o valor, ele não pode ser menor que o do pedido.
    const paidValue = body.amount ?? body.value;
    if (paidValue !== undefined && paidValue !== null && !Number.isFinite(Number(paidValue))) {
        console.error(`[webhook] valor pago inválido (${paidValue}) para o pedido ${order._id}`);
        res.status(400);
        throw new Error('Valor pago inválido');
    }
    if (paidValue !== undefined && paidValue !== null && Number(paidValue) + 0.009 < order.amount) {
        console.error(`[webhook] valor pago (${paidValue}) menor que o do pedido ${order._id} (${order.amount})`);
        res.status(409);
        throw new Error('Valor pago menor que o valor do pedido');
    }

    const result = await deliverOrder(order._id, transactionId ? String(transactionId) : null);
    if (result.alreadyPaid) {
        return res.status(200).json({ success: true, message: 'Pagamento já processado anteriormente' });
    }
    if (result.order.shortfall > 0) {
        console.error(`[webhook] ATENÇÃO: pedido ${order._id} pago mas faltaram ${result.order.shortfall} cota(s) — reembolsar o cliente`);
    }

    res.status(200).json({
        success: true,
        message: `Pagamento confirmado: ${result.delivered} cota(s) vendida(s)`,
    });
});

module.exports = { createOrder, handleWebhook };
