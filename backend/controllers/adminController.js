const asyncHandler = require('express-async-handler');
const mongoose = require('mongoose');
const Raffle = require('../models/Raffle');
const Quota = require('../models/Quota');
const User = require('../models/User');
const QuotaSwap = require('../models/QuotaSwap');
const Order = require('../models/Order');
const { deleteImage } = require('../middleware/uploadMiddleware');
const { formatRaffle, formatRaffles, deleteRaffle } = require('./raffleController');

const DEFAULT_PACKAGES = [10, 50, 100, 500];

// @desc    Estatísticas do painel
// @route   GET /api/admin/stats
// @access  Private/Admin
const getStats = asyncHandler(async (req, res) => {
    const [totalRaffles, activeRaffles, totalUsers, quotasAgg, soldQuotas] = await Promise.all([
        Raffle.countDocuments(),
        Raffle.countDocuments({ isActive: true }),
        User.countDocuments(),
        Raffle.aggregate([{ $group: { _id: null, total: { $sum: '$totalQuotas' } } }]),
        Quota.countDocuments({ status: 'sold' }),
    ]);

    res.json({
        success: true,
        data: {
            totalRaffles,
            activeRaffles,
            totalUsers,
            totalQuotas: quotasAgg[0] ? quotasAgg[0].total : 0,
            soldQuotas,
        },
    });
});

const httpError = (status, message) => Object.assign(new Error(message), { status });

// @desc    Troca (permuta 1 por 1) de números entre dois clientes da mesma rifa.
//          O número A vai para o cliente B e o número B vai para o cliente A:
//          cada cliente continua com exatamente a mesma quantidade de cotas.
//          Só números já pagos podem ser trocados, e toda troca fica no histórico.
// @route   POST /api/admin/swap-quota
// @access  Private/Admin
const swapQuota = asyncHandler(async (req, res) => {
    const { raffleId, userAId, numberA, userBId, numberB } = req.body;

    if (!raffleId || !userAId || !numberA || !userBId || !numberB) {
        res.status(400);
        throw new Error('A troca é sempre 1 por 1: informe a rifa, os dois clientes e um número de cada um');
    }

    for (const id of [raffleId, userAId, userBId]) {
        if (!mongoose.Types.ObjectId.isValid(id)) {
            res.status(400);
            throw new Error(`ID inválido: ${id}`);
        }
    }

    if (String(userAId) === String(userBId)) {
        res.status(400);
        throw new Error('Escolha dois clientes diferentes');
    }

    const raffle = await Raffle.findById(raffleId);
    if (!raffle) {
        res.status(404);
        throw new Error('Rifa não encontrada');
    }
    if (raffle.status === 'completed') {
        res.status(409);
        throw new Error('Esta rifa já foi sorteada: não é mais possível trocar números');
    }

    // As cotas são gravadas com zeros à esquerda (ex.: "0005"); aceita "5".
    const width = String(raffle.totalQuotas).length;
    const na = String(numberA).trim().padStart(width, '0');
    const nb = String(numberB).trim().padStart(width, '0');
    if (na === nb) {
        res.status(400);
        throw new Error('Os dois números precisam ser diferentes');
    }

    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            const [qa, qb] = await Promise.all([
                Quota.findOne({ raffleId, number: na }).session(session),
                Quota.findOne({ raffleId, number: nb }).session(session),
            ]);

            if (!qa || String(qa.ownerId) !== String(userAId)) throw httpError(404, `O número ${na} não pertence ao cliente A`);
            if (!qb || String(qb.ownerId) !== String(userBId)) throw httpError(404, `O número ${nb} não pertence ao cliente B`);
            if (qa.status !== 'sold' || qb.status !== 'sold') {
                throw httpError(409, 'Só números já pagos podem ser trocados');
            }

            // Atualizações condicionais: se algo mudou no meio do caminho, nada é alterado
            const [ra, rb] = await Promise.all([
                Quota.updateOne({ _id: qa._id, ownerId: userAId, status: 'sold' }, { $set: { ownerId: userBId } }, { session }),
                Quota.updateOne({ _id: qb._id, ownerId: userBId, status: 'sold' }, { $set: { ownerId: userAId } }, { session }),
            ]);
            if (ra.modifiedCount !== 1 || rb.modifiedCount !== 1) {
                throw httpError(409, 'Os números mudaram durante a troca. Atualize e tente novamente.');
            }

            await QuotaSwap.create([{ raffleId, adminId: req.user._id, userA: userAId, numberA: na, userB: userBId, numberB: nb }], { session });
        });
    } catch (error) {
        res.status(error.status || 400);
        throw error;
    } finally {
        await session.endSession();
    }

    res.json({
        success: true,
        message: `Troca feita: ${na} ↔ ${nb}. Cada cliente continua com a mesma quantidade de cotas.`,
    });
});

// Carrega a rifa e normaliza o número sorteado (aceita "42" para "0042")
const loadDrawTarget = async (req, res, rawNumber) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        res.status(400);
        throw new Error('ID de rifa inválido');
    }
    const raffle = await Raffle.findById(req.params.id);
    if (!raffle) {
        res.status(404);
        throw new Error('Rifa não encontrada');
    }
    const digits = String(rawNumber || '').trim();
    if (!/^\d+$/.test(digits)) {
        res.status(400);
        throw new Error('Informe o número sorteado (somente dígitos)');
    }
    const width = String(raffle.totalQuotas).length;
    if (digits.replace(/^0+/, '').length > width) {
        res.status(404);
        throw new Error(`O número ${digits} não existe nesta rifa (vai até ${String(raffle.totalQuotas).padStart(width, '0')})`);
    }
    return { raffle, number: digits.padStart(width, '0') };
};

// @desc    Etapa 1 do sorteio: verifica de quem é o número (não altera nada)
// @route   GET /api/admin/raffle/:id/draw?number=42
// @access  Private/Admin
const previewDraw = asyncHandler(async (req, res) => {
    const { raffle, number } = await loadDrawTarget(req, res, req.query.number);

    const quota = await Quota.findOne({ raffleId: raffle._id, number });
    if (!quota) {
        res.status(404);
        throw new Error(`O número ${number} não existe nesta rifa`);
    }

    const owner = quota.ownerId ? await User.findById(quota.ownerId).select('name email phone sequentialId') : null;
    const reasons = {
        available: 'Este número não foi vendido: ninguém é dono dele.',
        reserved: 'Este número está reservado, mas ainda não foi pago.',
    };

    res.json({
        success: true,
        data: {
            raffle: { id: raffle._id, title: raffle.title, formattedId: raffle.getFormattedId(), status: raffle.status },
            number,
            quotaStatus: quota.status,
            owner: owner ? { id: owner._id, name: owner.name, email: owner.email, phone: owner.phone, formattedLeadId: owner.getFormattedLeadId() } : null,
            canConfirm: raffle.status !== 'completed' && quota.status === 'sold' && Boolean(owner),
            reason: raffle.status === 'completed' ? 'Esta rifa já foi sorteada.' : (reasons[quota.status] || null),
        },
    });
});

// @desc    Etapa 2 do sorteio: confirma o vencedor e encerra a rifa (irreversível)
// @route   POST /api/admin/raffle/:id/draw   { winningNumber }
// @access  Private/Admin
const confirmDraw = asyncHandler(async (req, res) => {
    const { raffle, number } = await loadDrawTarget(req, res, req.body.winningNumber);

    if (raffle.status === 'completed') {
        res.status(409);
        throw new Error('Esta rifa já foi sorteada');
    }

    let winner;
    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            const quota = await Quota.findOne({ raffleId: raffle._id, number }).session(session);
            if (!quota) throw httpError(404, `O número ${number} não existe nesta rifa`);
            if (quota.status !== 'sold' || !quota.ownerId) {
                throw httpError(409, 'Só um número já pago pode ser o vencedor');
            }

            winner = await User.findById(quota.ownerId).select('name email phone').session(session);
            if (!winner) throw httpError(409, 'O dono deste número não existe mais');

            const result = await Raffle.updateOne(
                { _id: raffle._id, status: { $ne: 'completed' } },
                { $set: { status: 'completed', isActive: false, winningNumber: number, winnerId: winner._id, drawnAt: new Date() } },
                { session }
            );
            if (result.modifiedCount !== 1) throw httpError(409, 'Esta rifa já foi sorteada');
        });
    } catch (error) {
        res.status(error.status || 400);
        throw error;
    } finally {
        await session.endSession();
    }

    res.json({
        success: true,
        message: `Vencedor: ${winner.name} com o número ${number}. A rifa foi encerrada.`,
        data: { number, winner: { id: winner._id, name: winner.name, email: winner.email, phone: winner.phone } },
    });
});

// @desc    Histórico das trocas (mais recentes primeiro)
// @route   GET /api/admin/swaps
// @access  Private/Admin
const getSwaps = asyncHandler(async (req, res) => {
    const swaps = await QuotaSwap.find({})
        .sort({ createdAt: -1 })
        .limit(50)
        .populate('raffleId', 'title sequentialId')
        .populate('adminId', 'name email')
        .populate('userA', 'name email')
        .populate('userB', 'name email');

    const who = (u) => (u ? { name: u.name, email: u.email } : { name: 'Usuário removido', email: '' });

    res.json({
        success: true,
        data: swaps.map((s) => ({
            id: s._id,
            createdAt: s.createdAt,
            raffle: s.raffleId ? `${s.raffleId.title} (RFL-${String(s.raffleId.sequentialId || 0).padStart(6, '0')})` : 'Rifa excluída',
            admin: who(s.adminId),
            userA: who(s.userA),
            numberA: s.numberA,
            userB: who(s.userB),
            numberB: s.numberB,
        })),
    });
});

const parsePackages = (raw, totalQuotas) => {
    if (raw === undefined || raw === null || raw === '') return DEFAULT_PACKAGES.filter((p) => p <= totalQuotas);

    let list = raw;
    if (typeof raw === 'string') {
        try {
            list = JSON.parse(raw);
        } catch {
            list = raw.split(',');
        }
    }
    if (!Array.isArray(list)) list = [list];

    const packages = [...new Set(
        list.map((p) => parseInt(p, 10)).filter((p) => Number.isInteger(p) && p > 0 && p <= totalQuotas)
    )].sort((a, b) => a - b);

    return packages.length ? packages : DEFAULT_PACKAGES.filter((p) => p <= totalQuotas);
};

// @desc    Cria uma rifa (com imagem opcional) e gera todas as suas cotas
// @route   POST /api/admin/create-raffle
// @access  Private/Admin
const createRaffle = asyncHandler(async (req, res) => {
    const { title, description, pricePerQuota, totalQuotas, quickSelectPackages } = req.body;

    const fail = (message) => {
        if (req.file) deleteImage(req.file.filename);
        res.status(400);
        throw new Error(message);
    };

    if (!title || typeof title !== 'string' || !title.trim()) {
        fail('Título da rifa é obrigatório');
    }
    if (title.trim().length > 150) {
        fail('O título pode ter no máximo 150 caracteres');
    }
    if (description !== undefined && (typeof description !== 'string' || description.length > 2000)) {
        fail('A descrição pode ter no máximo 2.000 caracteres');
    }

    const priceNum = Number(pricePerQuota);
    if (!Number.isFinite(priceNum) || priceNum < 0.01) {
        fail('Preço por cota deve ser no mínimo R$ 0,01');
    }

    const quotasNum = Number(totalQuotas);
    if (!Number.isInteger(quotasNum) || quotasNum < 1 || quotasNum > 100000) {
        fail('Total de cotas deve ser um número inteiro entre 1 e 100.000');
    }

    const raffleData = {
        title: title.trim(),
        pricePerQuota: Math.round(priceNum * 100) / 100,
        totalQuotas: quotasNum,
        availableQuotas: quotasNum,
        isActive: false, // nasce como rascunho; o admin ativa pelo painel
        status: 'draft',
        quickSelectPackages: parsePackages(quickSelectPackages, quotasNum),
    };

    if (typeof description === 'string' && description.trim()) {
        raffleData.description = description.trim();
    }

    if (req.file) {
        raffleData.imageUrl = `/uploads/${req.file.filename}`;
        raffleData.imageFileName = req.file.filename;
    }

    const width = String(quotasNum).length;
    const session = await mongoose.startSession();
    let createdRaffle;

    try {
        await session.withTransaction(async () => {
            const [raffle] = await Raffle.create([raffleData], { session });

            const quotas = Array.from({ length: quotasNum }, (_, i) => ({
                raffleId: raffle._id,
                number: String(i + 1).padStart(width, '0'),
                status: 'available',
            }));
            await Quota.insertMany(quotas, { session });

            createdRaffle = raffle;
        });
    } catch (error) {
        if (req.file) deleteImage(req.file.filename);
        throw error;
    } finally {
        await session.endSession();
    }

    res.status(201).json({
        success: true,
        message: 'Rifa criada com sucesso! Ela está desativada; ative-a no painel para aparecer no site.',
        data: formatRaffle(createdRaffle, req, { includePrivate: true }),
    });
});

// @desc    Lista todas as rifas
// @route   GET /api/admin/raffles
// @access  Private/Admin
const getRaffles = asyncHandler(async (req, res) => {
    const raffles = await Raffle.find({}).sort({ createdAt: -1 });
    res.json({ success: true, data: await formatRaffles(raffles, req, { includePrivate: true }) });
});

// @desc    Detalhe de uma rifa
// @route   GET /api/admin/raffle/:id
// @access  Private/Admin
const getRaffle = asyncHandler(async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        res.status(400);
        throw new Error('ID de rifa inválido');
    }

    const raffle = await Raffle.findById(req.params.id);
    if (!raffle) {
        res.status(404);
        throw new Error('Rifa não encontrada');
    }

    const [data] = await formatRaffles([raffle], req, { includePrivate: true });
    res.json({ success: true, data });
});

// @desc    Compradores de uma rifa e os números de cada um
//          (`numbers` = pagos; `pendingNumbers` = reservados aguardando pagamento)
// @route   GET /api/admin/raffle/:id/buyers
// @access  Private/Admin
const getRaffleBuyers = asyncHandler(async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        res.status(400);
        throw new Error('ID de rifa inválido');
    }

    const raffle = await Raffle.findById(req.params.id);
    if (!raffle) {
        res.status(404);
        throw new Error('Rifa não encontrada');
    }

    const rows = await Quota.aggregate([
        { $match: { raffleId: raffle._id, status: { $in: ['sold', 'reserved'] } } },
        { $sort: { number: 1 } },
        {
            $group: {
                _id: { ownerId: '$ownerId', status: '$status' },
                numbers: { $push: '$number' },
                lastUpdate: { $max: '$updatedAt' },
            },
        },
    ]);

    const ownerIds = [...new Set(rows.map((r) => String(r._id.ownerId)))];
    const users = await User.find({ _id: { $in: ownerIds } }).select('name email phone sequentialId');
    const usersById = new Map(users.map((u) => [String(u._id), u]));

    const buyers = new Map();
    let sold = 0;
    let reserved = 0;
    for (const row of rows) {
        const userId = String(row._id.ownerId);
        if (!buyers.has(userId)) {
            const user = usersById.get(userId);
            buyers.set(userId, {
                userId,
                name: user ? user.name : 'Usuário removido',
                email: user ? user.email : '',
                phone: user ? user.phone : '',
                formattedLeadId: user ? user.getFormattedLeadId() : '',
                numbers: [],
                pendingNumbers: [],
                lastUpdate: row.lastUpdate,
            });
        }
        const buyer = buyers.get(userId);
        if (row._id.status === 'sold') {
            buyer.numbers.push(...row.numbers);
            sold += row.numbers.length;
        } else {
            buyer.pendingNumbers.push(...row.numbers);
            reserved += row.numbers.length;
        }
        if (row.lastUpdate > buyer.lastUpdate) buyer.lastUpdate = row.lastUpdate;
    }

    res.json({
        success: true,
        data: {
            raffle: { id: raffle._id, title: raffle.title, formattedId: raffle.getFormattedId(), totalQuotas: raffle.totalQuotas },
            totals: { sold, reserved, buyers: buyers.size },
            buyers: [...buyers.values()].sort((a, b) => new Date(b.lastUpdate) - new Date(a.lastUpdate)),
        },
    });
});

// @desc    Números de um cliente em todas as rifas
//          (`numbers` = pagos; `pendingNumbers` = reservados aguardando pagamento)
// @route   GET /api/admin/customer/:id/numbers
// @access  Private/Admin
const getCustomerNumbers = asyncHandler(async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        res.status(400);
        throw new Error('ID de cliente inválido');
    }

    const user = await User.findById(req.params.id).select('name email');
    if (!user) {
        res.status(404);
        throw new Error('Cliente não encontrado');
    }

    const quotas = await Quota.find({ ownerId: user._id, status: { $in: ['sold', 'reserved'] } })
        .sort({ number: 1 })
        .populate('raffleId', 'title sequentialId');

    const raffles = new Map();
    for (const quota of quotas) {
        if (!quota.raffleId) continue; // rifa excluída
        const key = String(quota.raffleId._id);
        if (!raffles.has(key)) {
            raffles.set(key, {
                raffleId: key,
                title: quota.raffleId.title,
                formattedId: `RFL-${String(quota.raffleId.sequentialId || 0).padStart(6, '0')}`,
                numbers: [],
                pendingNumbers: [],
            });
        }
        const group = raffles.get(key);
        (quota.status === 'sold' ? group.numbers : group.pendingNumbers).push(quota.number);
    }

    res.json({
        success: true,
        data: { userId: user._id, name: user.name, email: user.email, raffles: [...raffles.values()] },
    });
});

// @desc    Pedidos pagos que não receberam todas as cotas (pagamento chegou
//          depois da reserva expirar e a rifa já não tinha cotas): reembolsar.
// @route   GET /api/admin/refunds
// @access  Private/Admin
const getRefunds = asyncHandler(async (req, res) => {
    const orders = await Order.find({ status: 'paid', shortfall: { $gt: 0 } })
        .sort({ paidAt: -1 })
        .limit(100)
        .populate('userId', 'name email phone')
        .populate('raffleId', 'title sequentialId');

    res.json({
        success: true,
        data: orders.map((o) => ({
            id: o._id,
            paidAt: o.paidAt,
            transactionId: o.transactionId,
            customer: o.userId ? { name: o.userId.name, email: o.userId.email, phone: o.userId.phone } : null,
            raffle: o.raffleId ? `${o.raffleId.title} (RFL-${String(o.raffleId.sequentialId || 0).padStart(6, '0')})` : 'Rifa excluída',
            quantity: o.quantity,
            missing: o.shortfall,
            refundAmount: Math.round(o.shortfall * o.unitPrice * 100) / 100,
        })),
    });
});

module.exports = { getRefunds, getStats, swapQuota, getSwaps, previewDraw, confirmDraw, createRaffle, deleteRaffle, getRaffles, getRaffle, getRaffleBuyers, getCustomerNumbers };
