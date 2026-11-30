const asyncHandler = require('express-async-handler');
const mongoose = require('mongoose');
const User = require('../models/User');

const TZ = { timeZone: 'America/Sao_Paulo' };
const LEAD_FIELDS = 'leadId sequentialId name email phone createdAt isAdmin status totalQuotasPurchased totalSpent lastActivityAt firstRaffleAccessed participatedRaffles';

const formatRaffleRef = (raffle) => ({
    id: raffle._id,
    creationId: raffle.creationId,
    sequentialId: raffle.sequentialId,
    formattedId: `RFL-${String(raffle.sequentialId || 0).padStart(6, '0')}`,
    title: raffle.title,
});

// Formata um usuário como "lead". Rifas excluídas (populate nulo) são ignoradas.
const formatLead = (user) => ({
    id: user._id,
    leadId: user.leadId,
    sequentialId: user.sequentialId,
    formattedLeadId: user.getFormattedLeadId(),
    completeLeadId: user.getCompleteLeadId(),

    name: user.name,
    email: user.email,
    phone: user.phone || '',
    createdAt: user.createdAt,
    isAdmin: user.isAdmin || false,
    status: user.status || 'active',

    totalQuotasPurchased: user.totalQuotasPurchased || 0,
    totalSpent: user.totalSpent || 0,
    lastActivityAt: user.lastActivityAt,

    firstRaffleAccessed: user.firstRaffleAccessed ? formatRaffleRef(user.firstRaffleAccessed) : null,
    participatedRaffles: (user.participatedRaffles || [])
        .filter((p) => p.raffleId)
        .map((p) => ({
            ...formatRaffleRef(p.raffleId),
            raffleId: p.raffleId._id,
            quotasPurchased: p.quotasPurchased,
            totalSpent: p.totalSpent,
            participatedAt: p.participatedAt,
        })),

    registrationDate: new Date(user.createdAt).toLocaleDateString('pt-BR', TZ),
    registrationTime: new Date(user.createdAt).toLocaleTimeString('pt-BR', TZ),
    lastActivityDate: user.lastActivityAt ? new Date(user.lastActivityAt).toLocaleDateString('pt-BR', TZ) : 'Nunca',
    lastActivityTime: user.lastActivityAt ? new Date(user.lastActivityAt).toLocaleTimeString('pt-BR', TZ) : '',
});

const withRaffles = (query) => query
    .populate('firstRaffleAccessed', 'title creationId sequentialId')
    .populate('participatedRaffles.raffleId', 'title creationId sequentialId')
    .select(LEAD_FIELDS);

// @desc    Lista todos os leads (usuários)
// @route   GET /api/leads
// @access  Private/Admin
const getLeads = asyncHandler(async (req, res) => {
    const users = await withRaffles(User.find({}).sort({ sequentialId: -1 }));
    const data = users.map(formatLead);
    res.json({ success: true, count: data.length, data });
});

// @desc    Estatísticas dos leads
// @route   GET /api/leads/stats
// @access  Private/Admin
const getLeadStats = asyncHandler(async (req, res) => {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [totalUsers, adminUsers, activeUsers, recentUsers, monthlyUsers, usersWithQuotas, agg] = await Promise.all([
        User.countDocuments(),
        User.countDocuments({ isAdmin: true }),
        User.countDocuments({ status: 'active' }),
        User.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
        User.countDocuments({ createdAt: { $gte: thirtyDaysAgo } }),
        User.countDocuments({ totalQuotasPurchased: { $gt: 0 } }),
        User.aggregate([{
            $group: {
                _id: null,
                totalQuotas: { $sum: '$totalQuotasPurchased' },
                totalRevenue: { $sum: '$totalSpent' },
                avgQuotasPerUser: { $avg: '$totalQuotasPurchased' },
                avgSpentPerUser: { $avg: '$totalSpent' },
            },
        }]),
    ]);

    const totals = agg[0] || { totalQuotas: 0, totalRevenue: 0, avgQuotasPerUser: 0, avgSpentPerUser: 0 };
    delete totals._id;

    res.json({
        success: true,
        data: {
            totalUsers,
            adminUsers,
            regularUsers: totalUsers - adminUsers,
            activeUsers,
            recentUsers,
            monthlyUsers,
            usersWithQuotas,
            ...totals,
        },
    });
});

// @desc    Detalhe de um lead
// @route   GET /api/leads/:id
// @access  Private/Admin
const getLeadById = asyncHandler(async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        res.status(400);
        throw new Error('ID de lead inválido');
    }

    const user = await withRaffles(User.findById(req.params.id));
    if (!user) {
        res.status(404);
        throw new Error('Lead não encontrado');
    }

    res.json({ success: true, data: formatLead(user) });
});

module.exports = { getLeads, getLeadStats, getLeadById };
