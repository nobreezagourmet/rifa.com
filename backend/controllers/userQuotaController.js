const asyncHandler = require('express-async-handler');
const mongoose = require('mongoose');
const Quota = require('../models/Quota');
const Raffle = require('../models/Raffle');
const Order = require('../models/Order');
const QuotaSwap = require('../models/QuotaSwap');
const { audit } = require('../utils/audit');
const { httpError, isObjectIdString } = require('../utils/http');

// Trocas de número reservado permitidas por pedido (evita usar a troca para
// "varrer" a rifa testando quais números estão livres)
const MAX_SWAPS_PER_ORDER = Math.min(50, Math.max(1, parseInt(process.env.MAX_SWAPS_PER_ORDER, 10) || 10));


// @desc    Números do usuário logado, agrupados por rifa.
//          `numbers` = pagos (sold); `pendingNumbers` = reservados aguardando pagamento.
// @route   GET /api/auth/my-numbers
// @access  Private
const getMyNumbers = asyncHandler(async (req, res) => {
    const quotas = await Quota.find({
        ownerId: req.user._id,
        status: { $in: ['sold', 'reserved'] },
    })
        .sort({ number: 1 })
        .populate('raffleId', 'title status isActive winningNumber drawnAt');

    const groups = new Map();

    for (const quota of quotas) {
        if (!quota.raffleId) continue; // rifa excluída

        const key = String(quota.raffleId._id);
        if (!groups.has(key)) {
            groups.set(key, {
                id: key,
                raffleTitle: quota.raffleId.title,
                quotas: 0,
                numbers: [],
                pendingNumbers: [],
                date: quota.updatedAt || quota.createdAt,
                // Número sorteado da rifa (para destacar se o cliente ganhou)
                winningNumber: quota.raffleId.winningNumber || null,
                raffleStatus: Raffle.phaseOf(quota.raffleId),
                drawnAt: quota.raffleId.drawnAt || null,
                // Troca de número reservado: só com as vendas abertas
                canSwapPending: quota.raffleId.status === 'active' && quota.raffleId.isActive === true,
            });
        }

        const group = groups.get(key);
        if (quota.status === 'sold') {
            group.numbers.push(quota.number);
            group.quotas += 1;
        } else {
            group.pendingNumbers.push(quota.number);
        }

        const when = quota.updatedAt || quota.createdAt;
        if (when > group.date) group.date = when;
    }

    res.json(Array.from(groups.values()));
});

// @desc    Troca um número RESERVADO (PIX ainda não pago) do próprio cliente por
//          outro número DISPONÍVEL da mesma rifa. O valor do PIX não muda (1 por 1).
//          Regras: pedido do próprio usuário (sem IDOR: o pedido é buscado pelo
//          usuário logado), pendente e dentro do prazo; rifa com vendas abertas;
//          número novo livre (atualização condicional dentro de transação: dois
//          clientes nunca pegam o mesmo número); limite de trocas por pedido.
// @route   POST /api/auth/my-numbers/swap   { raffleId, from, to }
// @access  Private
const swapReservedNumber = asyncHandler(async (req, res) => {
    const { raffleId, from, to } = req.body;
    const userId = req.user._id;

    if (!isObjectIdString(raffleId)) {
        res.status(400);
        throw new Error('Rifa inválida');
    }
    const digits = (v) => ((typeof v === 'string' || typeof v === 'number') && /^\d{1,7}$/.test(String(v).trim()) ? String(v).trim() : null);
    const rawFrom = digits(from);
    const rawTo = digits(to);
    if (!rawFrom || !rawTo) {
        res.status(400);
        throw new Error('Informe o número reservado e o número desejado (só dígitos)');
    }

    const raffle = await Raffle.findById(raffleId);
    if (!raffle || raffle.status !== 'active' || !raffle.isActive) {
        res.status(409);
        throw new Error('As vendas desta rifa estão encerradas: não é possível trocar números');
    }
    const width = String(raffle.totalQuotas).length;
    if (rawTo.replace(/^0+/, '').length > width || Number(rawTo) < 1 || Number(rawTo) > raffle.totalQuotas) {
        res.status(400);
        throw new Error(`Escolha um número entre ${'1'.padStart(width, '0')} e ${raffle.totalQuotas}`);
    }
    const fromNumber = rawFrom.padStart(width, '0');
    const toNumber = rawTo.padStart(width, '0');
    if (fromNumber === toNumber) {
        res.status(400);
        throw new Error('Escolha um número diferente do atual');
    }

    let numbers;
    let orderId;
    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            numbers = null;
            const open = await Raffle.exists({ _id: raffle._id, status: 'active', isActive: true }).session(session);
            if (!open) throw httpError(409, 'As vendas desta rifa acabaram de ser encerradas');

            // O pedido é sempre do usuário logado: não existe como trocar número de outra pessoa
            const order = await Order.findOne({
                userId,
                raffleId: raffle._id,
                status: 'pending',
                numbers: fromNumber,
                expiresAt: { $gt: new Date() },
            }).session(session);
            if (!order) throw httpError(404, `O número ${fromNumber} não está reservado para você (ou o PIX já foi pago/expirou)`);
            if ((order.swapCount || 0) >= MAX_SWAPS_PER_ORDER) {
                throw httpError(429, `Limite de ${MAX_SWAPS_PER_ORDER} trocas por pedido atingido`);
            }

            // 1) Pega o número novo, só se estiver livre (condição atômica)
            const took = await Quota.updateOne(
                { raffleId: raffle._id, number: toNumber, status: 'available' },
                { $set: { status: 'reserved', ownerId: userId, reservationTimestamp: new Date(), orderId: order._id } },
                { session }
            );
            if (took.modifiedCount !== 1) throw httpError(409, `O número ${toNumber} não está disponível. Escolha outro.`);

            // 2) Devolve o número antigo ao estoque (só se ainda for deste cliente)
            const released = await Quota.updateOne(
                { raffleId: raffle._id, number: fromNumber, status: 'reserved', ownerId: userId },
                { $set: { status: 'available' }, $unset: { ownerId: 1, reservationTimestamp: 1, orderId: 1 } },
                { session }
            );
            if (released.modifiedCount !== 1) throw httpError(409, 'Sua reserva mudou durante a troca. Atualize a página e tente de novo.');

            // 3) Atualiza o pedido (o webhook entrega exatamente estes números)
            numbers = order.numbers.map((n) => (n === fromNumber ? toNumber : n)).sort();
            const updated = await Order.updateOne(
                { _id: order._id, status: 'pending', swapCount: order.swapCount || 0 },
                { $set: { numbers }, $inc: { swapCount: 1 } },
                { session }
            );
            if (updated.modifiedCount !== 1) throw httpError(409, 'O pedido mudou durante a troca. Atualize a página e tente de novo.');

            await QuotaSwap.create([{
                kind: 'reserved', raffleId: raffle._id, orderId: order._id,
                userA: userId, numberA: fromNumber, numberB: toNumber,
            }], { session });
            orderId = order._id;
        });
    } catch (error) {
        res.status(error.status || 500);
        throw error;
    } finally {
        await session.endSession();
    }

    audit('troca_reserva', { user: req.user, req, status: 200, detail: `pedido ${orderId}: ${fromNumber} → ${toNumber}` });
    res.json({
        success: true,
        message: `Número ${fromNumber} trocado por ${toNumber}. O valor do PIX continua o mesmo.`,
        data: { raffleId: String(raffle._id), from: fromNumber, to: toNumber, numbers },
    });
});

module.exports = { getMyNumbers, swapReservedNumber, MAX_SWAPS_PER_ORDER };
