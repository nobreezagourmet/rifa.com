const jwt = require('jsonwebtoken');
const asyncHandler = require('express-async-handler');
const User = require('../models/User');

// Exige um JWT válido no header "Authorization: Bearer <token>" e carrega
// o usuário real do banco. Não existe nenhum fallback: token inválido,
// expirado ou de usuário inexistente => 401.
const protect = asyncHandler(async (req, res, next) => {
    const header = req.headers.authorization || '';

    if (!header.startsWith('Bearer ')) {
        res.status(401);
        throw new Error('Não autorizado: token ausente');
    }

    const token = header.slice('Bearer '.length).trim();

    let decoded;
    try {
        decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch (error) {
        res.status(401);
        throw new Error(error.name === 'TokenExpiredError'
            ? 'Sessão expirada. Faça login novamente.'
            : 'Não autorizado: token inválido');
    }

    const user = await User.findById(decoded.id).select('-password');

    if (!user) {
        res.status(401);
        throw new Error('Não autorizado: usuário não encontrado');
    }

    if (user.status === 'suspended') {
        res.status(403);
        throw new Error('Conta suspensa');
    }

    // Senha trocada depois que este token foi emitido: o token não vale mais
    if (user.passwordChangedAt && decoded.iat * 1000 < user.passwordChangedAt.getTime()) {
        res.status(401);
        throw new Error('Sua senha foi alterada. Faça login novamente.');
    }

    req.user = user;
    next();
});

// Deve ser usado sempre DEPOIS de `protect`.
const admin = (req, res, next) => {
    if (req.user && req.user.isAdmin) {
        return next();
    }
    res.status(403);
    throw new Error('Acesso restrito a administradores');
};

module.exports = { protect, admin };
