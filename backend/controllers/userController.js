const asyncHandler = require('express-async-handler');
const bcrypt = require('bcryptjs');
const generateToken = require('../utils/generateToken');
const User = require('../models/User');
const { accountLock } = require('../middleware/security');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LIMITS = { name: 100, email: 254, passwordMin: 8, passwordMax: 128 };

// Hash fixo usado quando o e-mail não existe: o login leva o mesmo tempo
// nos dois casos, então não dá para descobrir quais e-mails têm conta.
const DUMMY_HASH = bcrypt.hashSync('senha-inexistente-para-tempo-constante', 10);

// O schema grava o e-mail em minúsculas; a busca precisa fazer o mesmo,
// senão quem se cadastrou com letra maiúscula não consegue logar.
const normalizeEmail = (email) => (typeof email === 'string' ? email.trim().toLowerCase() : '');

const userPayload = (user) => ({
    _id: user._id,
    name: user.name,
    email: user.email,
    isAdmin: user.isAdmin,
    token: generateToken(user._id, user.isAdmin),
});

// @desc    Login
// @route   POST /api/auth/login
// @access  Public (com limite de tentativas)
const authUser = asyncHandler(async (req, res) => {
    const email = normalizeEmail(req.body.email);
    const { password } = req.body;

    if (!email || email.length > LIMITS.email || typeof password !== 'string' || !password || password.length > LIMITS.passwordMax) {
        res.status(400);
        throw new Error('Informe e-mail e senha');
    }

    const locked = accountLock.remaining(email);
    if (locked) {
        res.setHeader('Retry-After', String(locked));
        res.status(429);
        throw new Error(`Conta bloqueada temporariamente por excesso de senhas erradas. Tente novamente em ${Math.ceil(locked / 60)} minuto(s).`);
    }

    const user = await User.findOne({ email });
    const ok = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);

    if (!user || !ok) {
        accountLock.fail(email);
        res.status(401);
        throw new Error('E-mail ou senha inválidos');
    }
    accountLock.success(email);

    if (user.status === 'suspended') {
        res.status(403);
        throw new Error('Conta suspensa');
    }

    if (user.isAdmin) console.log(`[auth] login de administrador: ${user.email} (${req.ip})`);

    res.json({ success: true, data: userPayload(user) });
});

// @desc    Cadastro
// @route   POST /api/auth/register
// @access  Public (com limite de cadastros por IP)
const registerUser = asyncHandler(async (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
    const email = normalizeEmail(req.body.email);
    const phone = typeof req.body.phone === 'string' ? req.body.phone.replace(/\D/g, '') : '';
    const { password } = req.body;

    if (!name || name.length < 2) {
        res.status(400);
        throw new Error('Nome é obrigatório');
    }
    if (name.length > LIMITS.name || /[<>]/.test(name)) {
        res.status(400);
        throw new Error(`Nome inválido (máximo ${LIMITS.name} caracteres, sem < ou >)`);
    }
    if (email.length > LIMITS.email || !EMAIL_REGEX.test(email)) {
        res.status(400);
        throw new Error('E-mail inválido');
    }
    if (phone.length < 10 || phone.length > 11) {
        res.status(400);
        throw new Error('Telefone inválido (use DDD + número)');
    }
    if (typeof password !== 'string' || password.length < LIMITS.passwordMin || password.length > LIMITS.passwordMax) {
        res.status(400);
        throw new Error(`A senha deve ter entre ${LIMITS.passwordMin} e ${LIMITS.passwordMax} caracteres`);
    }

    if (await User.exists({ email })) {
        res.status(400);
        throw new Error('Este e-mail já está cadastrado');
    }

    // Somente estes campos são aceitos (isAdmin nunca vem do cliente).
    // Dois cadastros simultâneos podem disputar o mesmo número sequencial:
    // nesse caso tenta de novo em vez de devolver erro ao cliente.
    let user;
    for (let attempt = 1; ; attempt += 1) {
        try {
            user = await User.create({ name, email, phone, password });
            break;
        } catch (error) {
            const sequentialClash = error.code === 11000 && error.keyValue && 'sequentialId' in error.keyValue;
            if (!sequentialClash || attempt >= 5) throw error;
        }
    }

    res.status(201).json({
        success: true,
        message: 'Cadastro realizado com sucesso',
        data: userPayload(user),
    });
});

module.exports = { authUser, registerUser };
