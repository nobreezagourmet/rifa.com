const asyncHandler = require('express-async-handler');
const User = require('../models/User');

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Filtro de busca por nome, e-mail, telefone ou código (LED-000123)
const buildSearch = (raw) => {
    const q = typeof raw === 'string' ? raw.trim().slice(0, 100) : '';
    if (!q) return {};
    const rx = new RegExp(escapeRegex(q), 'i');
    const or = [{ name: rx }, { email: rx }];
    const digits = q.replace(/\D/g, '');
    if (digits.length >= 3) or.push({ phone: new RegExp(escapeRegex(digits)) });
    const code = q.match(/^(?:LED-?)?0*(\d{1,9})$/i);
    if (code) or.push({ sequentialId: Number(code[1]) });
    return { $or: or };
};

// @desc    Lista os clientes cadastrados (visão simplificada), com busca e paginação
// @route   GET /api/customers?q=&page=1&limit=50
// @access  Private/Admin
const getAllCustomers = asyncHandler(async (req, res) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 1000);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const filter = buildSearch(req.query.q);

    const [total, users] = await Promise.all([
        User.countDocuments(filter),
        User.find(filter)
            .sort({ createdAt: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .select('leadId sequentialId name email phone createdAt isAdmin status'),
    ]);

    const data = users.map((user) => ({
        id: user._id,
        leadId: user.leadId,
        sequentialId: user.sequentialId,
        formattedLeadId: user.getFormattedLeadId(),
        name: user.name,
        email: user.email,
        phone: user.phone || '',
        createdAt: user.createdAt,
        registrationDate: new Date(user.createdAt).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
        registrationTime: new Date(user.createdAt).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
        isAdmin: user.isAdmin,
        status: user.status || 'active',
    }));

    res.json({ success: true, count: data.length, total, page, pages: Math.max(1, Math.ceil(total / limit)), data });
});

// @desc    Estatísticas de clientes
// @route   GET /api/customers/stats
// @access  Private/Admin
const getCustomerStats = asyncHandler(async (req, res) => {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [totalCustomers, adminCustomers, activeCustomers, recentCustomers, monthlyCustomers] = await Promise.all([
        User.countDocuments(),
        User.countDocuments({ isAdmin: true }),
        User.countDocuments({ status: 'active' }),
        User.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
        User.countDocuments({ createdAt: { $gte: thirtyDaysAgo } }),
    ]);

    res.json({
        success: true,
        data: {
            totalCustomers,
            adminCustomers,
            regularCustomers: totalCustomers - adminCustomers,
            activeCustomers,
            recentCustomers,
            monthlyCustomers,
        },
    });
});

module.exports = { getAllCustomers, getCustomerStats };
