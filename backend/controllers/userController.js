const asyncHandler = require('express-async-handler');
const bcrypt = require('bcryptjs');
const generateToken = require('../utils/generateToken');
const User = require('../models/User');
const { accountLock, twoFactorLock } = require('../middleware/security');
const { checkPassword } = require('../utils/passwordPolicy');
const totp = require('../utils/totp');
const { audit } = require('../utils/audit');
const { verifyCaptcha } = require('../utils/captcha');
const { normalizeCpf, isValidCpf } = require('../utils/cpf');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// passwordMax (128) vale só no LOGIN: contas antigas podem ter senha longa (o bcrypt
// compara os mesmos 72 bytes). Senhas NOVAS são limitadas a 72 bytes (passwordPolicy).
const LIMITS = { name: 100, email: 254, passwordMin: 8, passwordMax: 128 };
const EMAIL_UNAVAILABLE = 'Não foi possível criar a conta com este e-mail. Se você já tem cadastro, use "Fazer login".';

// Hash fixo usado quando o e-mail não existe: o login leva o mesmo tempo
// nos dois casos, então não dá para descobrir quais e-mails têm conta.
const DUMMY_HASH = bcrypt.hashSync('senha-inexistente-para-tempo-constante', 12);

// O schema grava o e-mail em minúsculas; a busca precisa fazer o mesmo,
// senão quem se cadastrou com letra maiúscula não consegue logar.
const normalizeEmail = (email) => (typeof email === 'string' ? email.trim().toLowerCase() : '');

const userPayload = (user) => ({
    _id: user._id,
    name: user.name,
    email: user.email,
    isAdmin: user.isAdmin,
    totpEnabled: Boolean(user.totpEnabled),
    token: generateToken(user._id, user.isAdmin),
});

// Confere o código do app autenticador e grava o passo usado de forma atômica
// (o mesmo código não serve duas vezes).
const checkTotp = async (user, code) => {
    let step = null;
    try {
        step = totp.verify(totp.decrypt(user.totpSecret), code, user.totpLastStep);
    } catch (error) {
        console.error('[2fa] segredo ilegível (JWT_SECRET mudou?):', error.message);
    }
    return step !== null && User.updateOne(
        { _id: user._id, totpLastStep: { $lt: step } },
        { $set: { totpLastStep: step } }
    ).then((r) => r.modifiedCount === 1);
};

const lockedMessage = (seconds) => `Conta bloqueada temporariamente por excesso de senhas erradas. Tente novamente em ${Math.ceil(seconds / 60)} minuto(s).`;

// @desc    Login
// @route   POST /api/auth/login
// @access  Public (com limite de tentativas)
const authUser = asyncHandler(async (req, res) => {
    const email = normalizeEmail(req.body.email);
    const { password } = req.body;
    const code = typeof req.body.code === 'string' || typeof req.body.code === 'number' ? String(req.body.code).slice(0, 20) : '';

    if (!email || email.length > LIMITS.email || typeof password !== 'string' || !password || password.length > LIMITS.passwordMax) {
        res.status(400);
        throw new Error('Informe e-mail e senha');
    }

    // A senha é sempre conferida (mesmo tempo de resposta em todos os casos)
    const locked = await accountLock.remaining(email);
    const user = await User.findOne({ email }).select('+password +totpSecret +totpLastStep');
    const ok = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);
    const has2fa = Boolean(user && user.isAdmin && user.totpEnabled);
    let codeVerified = false;

    if (locked) {
        // Conta bloqueada (talvez por um estranho tentando senhas). O dono com 2FA
        // ainda entra mandando senha E código certos na MESMA tentativa — senão
        // qualquer um trancaria o admin fora do painel só errando a senha.
        // Para quem não tem os dois, a resposta é sempre igual: não revela se a senha estava certa.
        if (has2fa && ok && code && !(await twoFactorLock.remaining(email))) {
            codeVerified = await checkTotp(user, code);
            if (!codeVerified) {
                await twoFactorLock.fail(email);
                audit('login_falhou', { user, req, status: 429, detail: 'código 2FA inválido durante bloqueio' });
            }
        }
        if (!codeVerified) {
            res.setHeader('Retry-After', String(locked));
            return res.status(429).json({ success: false, locked: true, message: lockedMessage(locked) });
        }
        audit('login_durante_bloqueio', { user, req, status: 200, detail: 'senha + código 2FA corretos' });
    }

    if (!user || !ok) {
        await accountLock.fail(email);
        if (user && user.isAdmin) audit('login_falhou', { user, req, status: 401, detail: 'senha errada' });
        res.status(401);
        throw new Error('E-mail ou senha inválidos');
    }

    if (user.status === 'suspended') {
        res.status(403);
        throw new Error('Conta suspensa');
    }

    // Verificação em duas etapas: senha certa ainda não basta
    if (has2fa && !codeVerified) {
        if (!code) {
            // Senha certa, falta o código: é uma etapa do login, não um erro (sem 401 vermelho no console)
            return res.status(200).json({ success: false, needs2fa: true, message: 'Digite o código de 6 dígitos do aplicativo autenticador.' });
        }
        const blocked2fa = await twoFactorLock.remaining(email);
        if (blocked2fa) {
            res.setHeader('Retry-After', String(blocked2fa));
            return res.status(429).json({ success: false, needs2fa: true, message: `Muitos códigos errados. Tente novamente em ${Math.ceil(blocked2fa / 60)} minuto(s).` });
        }
        if (!(await checkTotp(user, code))) {
            await accountLock.fail(email);
            await twoFactorLock.fail(email);
            audit('login_falhou', { user, req, status: 401, detail: 'código 2FA inválido' });
            return res.status(401).json({ success: false, needs2fa: true, message: 'Código inválido ou já usado. Aguarde o próximo código e tente de novo.' });
        }
    }
    await accountLock.success(email);
    await twoFactorLock.success(email);

    // Hash antigo (custo menor): atualiza para o custo atual sem derrubar sessões
    if (user.needsRehash()) {
        user.password = password;
        user.$locals.rehashOnly = true;
        await user.save();
    }

    if (user.isAdmin) audit('login', { user, req, status: 200, detail: user.totpEnabled ? 'com 2FA' : 'SEM 2FA' });

    res.json({ success: true, data: userPayload(user) });
});

// @desc    Cadastro
// @route   POST /api/auth/register
// @access  Public (com limite de cadastros por IP)
const registerUser = asyncHandler(async (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
    const email = normalizeEmail(req.body.email);
    const phone = typeof req.body.phone === 'string' ? req.body.phone.replace(/\D/g, '') : '';
    const cpf = typeof req.body.cpf === 'string' ? normalizeCpf(req.body.cpf) : '';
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
    // CPF: o gateway PIX exige o de quem paga
    if (!isValidCpf(cpf)) {
        res.status(400);
        throw new Error('CPF inválido. Confira os números digitados.');
    }
    const weak = checkPassword(password, { min: LIMITS.passwordMin, email, name });
    if (weak) {
        res.status(400);
        throw new Error(weak);
    }

    // CAPTCHA por último: o token só pode ser usado uma vez, então não é
    // gasto quando o formulário tem erro de digitação.
    if (!(await verifyCaptcha(req.body.captchaToken, req.ip, 'register'))) {
        res.status(400);
        throw new Error('Confirme que você não é um robô e tente novamente.');
    }

    // Mensagem neutra: não confirma de forma explícita quem tem conta.
    // (O CAPTCHA e o limite de cadastros por IP impedem testar e-mails em massa.)
    if (await User.exists({ email })) {
        res.status(400);
        throw new Error(EMAIL_UNAVAILABLE);
    }

    // Somente estes campos são aceitos (isAdmin nunca vem do cliente).
    // Dois cadastros simultâneos podem disputar o mesmo número sequencial:
    // nesse caso tenta de novo em vez de devolver erro ao cliente.
    let user;
    for (let attempt = 1; ; attempt += 1) {
        try {
            user = await User.create({ name, email, phone, cpf, password });
            break;
        } catch (error) {
            // Dois cadastros simultâneos com o mesmo e-mail: mesma mensagem neutra
            if (error.code === 11000 && error.keyValue && 'email' in error.keyValue) {
                res.status(400);
                throw new Error(EMAIL_UNAVAILABLE);
            }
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

// @desc    Sair: invalida TODOS os tokens deste usuário (em todos os aparelhos)
// @route   POST /api/auth/logout
// @access  Private
const logoutUser = asyncHandler(async (req, res) => {
    // Arredonda para o segundo (o "iat" do token é em segundos)
    await User.updateOne({ _id: req.user._id }, { $set: { tokensValidAfter: new Date(Math.floor(Date.now() / 1000) * 1000 + 1000) } });
    if (req.user.isAdmin) audit('logout', { user: req.user, req, status: 200 });
    res.json({ success: true, message: 'Sessão encerrada em todos os aparelhos' });
});

module.exports = { authUser, registerUser, logoutUser };
