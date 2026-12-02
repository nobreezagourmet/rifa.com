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
const { maskEmail } = require('../utils/mask');
const notify = require('../utils/notify');
const crypto = require('crypto');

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

// ---------- Área do cliente ("Minha conta") ----------

// O CPF completo nunca volta para o navegador: só o meio, para conferência
const maskCpf = (cpf) => (cpf ? `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**` : null);

const profilePayload = (user) => ({
    name: user.name,
    email: user.email,
    phone: user.phone,
    cpf: maskCpf(user.cpf),
    hasCpf: Boolean(user.cpf),
    // Troca de e-mail esperando o código (só enquanto o código vale)
    pendingEmail: user.pendingEmail && user.pendingEmailExpires && user.pendingEmailExpires > new Date() ? user.pendingEmail : null,
});

// Troca de e-mail: código de 6 dígitos enviado ao e-mail NOVO
const EMAIL_CHANGE_MINUTES = 15;
const EMAIL_CHANGE_MAX_ATTEMPTS = 5;
const EMAIL_CHANGE_RESEND_SECONDS = 60;
// HMAC ligado à conta E ao e-mail pedido: o código não serve para outro e-mail
const hashEmailChangeCode = (userId, email, code) => crypto.createHmac('sha256', process.env.JWT_SECRET)
    .update(`email-change:${userId}:${email}:${code}`).digest('hex');
const PROFILE_SELECT = '+cpf +pendingEmail +pendingEmailExpires';

// Confere a senha atual em ações sensíveis, com o mesmo bloqueio por
// excesso de erros do login (não dá para descobrir a senha por aqui).
const confirmCurrentPassword = async (user, password, res) => {
    const locked = await accountLock.remaining(user.email);
    if (locked) {
        res.setHeader('Retry-After', String(locked));
        res.status(429);
        throw new Error(lockedMessage(locked));
    }
    if (typeof password !== 'string' || !password) {
        res.status(400);
        throw new Error('Digite sua senha atual para confirmar a alteração');
    }
    if (password.length > LIMITS.passwordMax || !(await user.matchPassword(password))) {
        await accountLock.fail(user.email);
        res.status(400);
        throw new Error('Senha atual incorreta');
    }
    await accountLock.success(user.email);
};

// @desc    Dados do cliente logado
// @route   GET /api/auth/me
// @access  Private
const getMyProfile = asyncHandler(async (req, res) => {
    const user = await User.findById(req.user._id).select(PROFILE_SELECT);
    if (!user) {
        res.status(404);
        throw new Error('Conta não encontrada');
    }
    res.json({ success: true, data: profilePayload(user) });
});

// @desc    Atualiza os dados do cliente. Nome e telefone: direto.
//          CPF (vai no PIX): pede a senha atual.
//          E-mail (é o login): pede a senha atual E um código enviado ao e-mail
//          novo; só troca depois de confirmado (POST /api/auth/me/email/confirm).
// @route   PUT /api/auth/me
// @access  Private
const updateMyProfile = asyncHandler(async (req, res) => {
    const user = await User.findById(req.user._id).select(`${PROFILE_SELECT} +password +pendingEmailSentAt`);
    if (!user) {
        res.status(404);
        throw new Error('Conta não encontrada');
    }
    const body = req.body || {};
    const changes = {};

    if (body.name !== undefined) {
        const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
        if (name.length < 2 || name.length > LIMITS.name || /[<>]/.test(name)) {
            res.status(400);
            throw new Error(`Nome inválido (de 2 a ${LIMITS.name} caracteres, sem < ou >)`);
        }
        if (name !== user.name) changes.name = name;
    }
    if (body.phone !== undefined) {
        const phone = typeof body.phone === 'string' ? body.phone.replace(/\D/g, '') : '';
        if (phone.length < 10 || phone.length > 11) {
            res.status(400);
            throw new Error('Telefone inválido (use DDD + número)');
        }
        if (phone !== user.phone) changes.phone = phone;
    }
    if (body.email !== undefined) {
        const email = normalizeEmail(body.email);
        if (email.length > LIMITS.email || !EMAIL_REGEX.test(email)) {
            res.status(400);
            throw new Error('E-mail inválido');
        }
        if (email !== user.email) changes.email = email;
    }
    if (body.cpf !== undefined && body.cpf !== '') {
        if (typeof body.cpf !== 'string' || !isValidCpf(body.cpf)) {
            res.status(400);
            throw new Error('CPF inválido. Confira os números digitados.');
        }
        const cpf = normalizeCpf(body.cpf);
        if (cpf !== user.cpf) changes.cpf = cpf;
    }

    if (Object.keys(changes).length === 0) {
        return res.json({ success: true, message: 'Nada foi alterado', data: profilePayload(user) });
    }

    if (changes.email || changes.cpf) {
        await confirmCurrentPassword(user, body.currentPassword, res);
    }
    if (changes.email && await User.exists({ email: changes.email, _id: { $ne: user._id } })) {
        res.status(400);
        throw new Error('Este e-mail não pode ser usado. Escolha outro.');
    }

    // E-mail novo: não troca agora. Manda um código para ele e guarda a troca
    // como pendente (confirma que o e-mail existe e é mesmo do cliente).
    const newEmail = changes.email;
    delete changes.email;
    let emailMessage = '';
    if (newEmail) {
        const recentlySent = user.pendingEmail === newEmail && user.pendingEmailSentAt
            && Date.now() - user.pendingEmailSentAt.getTime() < EMAIL_CHANGE_RESEND_SECONDS * 1000
            && user.pendingEmailExpires > new Date();
        if (!recentlySent) {
            if (!notify.availableChannels().email) {
                res.status(503);
                throw new Error('A troca de e-mail está indisponível no momento. Tente mais tarde.');
            }
            const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
            try {
                await notify.sendEmailChangeCode({ to: newEmail, name: user.name, code, minutes: EMAIL_CHANGE_MINUTES });
            } catch (error) {
                console.error(`[troca de e-mail] falha ao enviar o código para ${maskEmail(newEmail)}: ${error.message}`);
                res.status(502);
                throw new Error('Não foi possível enviar o código para o novo e-mail. Confira o endereço e tente de novo.');
            }
            Object.assign(user, {
                pendingEmail: newEmail,
                pendingEmailCodeHash: hashEmailChangeCode(user._id, newEmail, code),
                pendingEmailExpires: new Date(Date.now() + EMAIL_CHANGE_MINUTES * 60 * 1000),
                pendingEmailAttempts: 0,
                pendingEmailSentAt: new Date(),
            });
        }
        emailMessage = `Enviamos um código de 6 dígitos para ${newEmail}. Digite-o abaixo para confirmar a troca do e-mail.`;
    }

    Object.assign(user, changes);
    await user.save();

    const changed = Object.keys(changes);
    if (user.isAdmin && changed.length) {
        audit('perfil_alterado', { user, req, status: 200, detail: `campos: ${changed.join(', ')}` });
    }
    const message = emailMessage
        ? (changed.length ? `Dados atualizados. ${emailMessage}` : emailMessage)
        : 'Dados atualizados';
    res.json({ success: true, message, data: profilePayload(user) });
});

// @desc    Confirma a troca de e-mail com o código enviado ao e-mail novo
// @route   POST /api/auth/me/email/confirm   body: { code }
// @access  Private
const confirmEmailChange = asyncHandler(async (req, res) => {
    const user = await User.findById(req.user._id)
        .select(`${PROFILE_SELECT} +pendingEmailCodeHash +pendingEmailAttempts`);
    if (!user) {
        res.status(404);
        throw new Error('Conta não encontrada');
    }
    const code = typeof req.body.code === 'string' ? req.body.code.replace(/\D/g, '') : '';
    const invalid = 'Código inválido ou expirado. Peça a troca de e-mail de novo.';

    if (!user.pendingEmail || !user.pendingEmailCodeHash || !user.pendingEmailExpires || user.pendingEmailExpires < new Date()
        || user.pendingEmailAttempts >= EMAIL_CHANGE_MAX_ATTEMPTS) {
        res.status(400);
        throw new Error(invalid);
    }
    if (code.length !== 6) {
        res.status(400);
        throw new Error('Digite o código de 6 dígitos enviado ao novo e-mail');
    }

    const expected = Buffer.from(user.pendingEmailCodeHash);
    const received = Buffer.from(hashEmailChangeCode(user._id, user.pendingEmail, code));
    if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) {
        const updated = await User.findOneAndUpdate({ _id: user._id }, { $inc: { pendingEmailAttempts: 1 } }, { new: true })
            .select('+pendingEmailAttempts');
        const left = EMAIL_CHANGE_MAX_ATTEMPTS - (updated ? updated.pendingEmailAttempts : EMAIL_CHANGE_MAX_ATTEMPTS);
        res.status(400);
        throw new Error(left > 0 ? `Código incorreto. Você ainda tem ${left} tentativa(s).` : invalid);
    }

    // Alguém pode ter se cadastrado com esse e-mail enquanto o código estava pendente
    const newEmail = user.pendingEmail;
    if (await User.exists({ email: newEmail, _id: { $ne: user._id } })) {
        res.status(400);
        throw new Error('Este e-mail não pode ser usado. Escolha outro.');
    }

    const oldEmail = user.email;
    Object.assign(user, {
        email: newEmail,
        pendingEmail: null,
        pendingEmailCodeHash: null,
        pendingEmailExpires: null,
        pendingEmailAttempts: 0,
        pendingEmailSentAt: null,
    });
    try {
        await user.save();
    } catch (error) {
        if (error.code === 11000 && error.keyValue && 'email' in error.keyValue) {
            res.status(400);
            throw new Error('Este e-mail não pode ser usado. Escolha outro.');
        }
        throw error;
    }

    audit('email_alterado', { user, req, status: 200, detail: `${maskEmail(oldEmail)} → ${maskEmail(newEmail)} (confirmado por código)` });
    // Aviso para o e-mail antigo (se a troca não foi do dono, ele fica sabendo)
    notify.sendEmailChangedNotice({ to: oldEmail, name: user.name, newEmail })
        .catch((error) => console.error(`[troca de e-mail] falha ao avisar o e-mail antigo ${maskEmail(oldEmail)}: ${error.message}`));

    res.json({ success: true, message: 'E-mail confirmado e alterado! Use o novo e-mail para entrar.', data: profilePayload(user) });
});

// @desc    Cancela a troca de e-mail pendente
// @route   DELETE /api/auth/me/email/pending
// @access  Private
const cancelEmailChange = asyncHandler(async (req, res) => {
    await User.updateOne({ _id: req.user._id }, {
        $set: { pendingEmail: null, pendingEmailCodeHash: null, pendingEmailExpires: null, pendingEmailAttempts: 0, pendingEmailSentAt: null },
    });
    const user = await User.findById(req.user._id).select(PROFILE_SELECT);
    res.json({ success: true, message: 'Troca de e-mail cancelada', data: profilePayload(user) });
});

// @desc    Troca a senha do cliente logado. Os logins em outros aparelhos
//          deixam de valer; quem trocou recebe um login novo.
// @route   PUT /api/auth/me/password
// @access  Private
const changeMyPassword = asyncHandler(async (req, res) => {
    const user = await User.findById(req.user._id).select('+password');
    if (!user) {
        res.status(404);
        throw new Error('Conta não encontrada');
    }
    const { currentPassword, newPassword } = req.body || {};
    await confirmCurrentPassword(user, currentPassword, res);

    if (typeof newPassword !== 'string') {
        res.status(400);
        throw new Error('Informe a nova senha');
    }
    if (newPassword === currentPassword) {
        res.status(400);
        throw new Error('A nova senha precisa ser diferente da atual');
    }
    const weak = checkPassword(newPassword, { min: LIMITS.passwordMin, email: user.email, name: user.name });
    if (weak) {
        res.status(400);
        throw new Error(weak);
    }

    user.password = newPassword; // o model gera o hash e marca passwordChangedAt
    await user.save();
    audit('senha_alterada', { user, req, status: 200, detail: 'pela área do cliente' });

    res.json({ success: true, message: 'Senha alterada. Os outros aparelhos foram desconectados.', data: userPayload(user) });
});

// ---------- Recuperação de conta ("Esqueci minha senha") ----------
// O cliente informa o e-mail e escolhe onde receber um código de 6 dígitos:
// no e-mail ou no WhatsApp (telefone) do cadastro. Com o código, cria uma
// senha nova. A resposta do pedido é sempre a mesma, exista a conta ou não.
const RESET_MINUTES = 15;
const RESET_MAX_ATTEMPTS = 5;
const RESET_RESEND_SECONDS = 60;
const RECOVERY_SENT = 'Se existir uma conta com esse e-mail, enviamos um código de 6 dígitos para o canal escolhido. Ele vale por 15 minutos.';
const RESET_INVALID = 'Código inválido ou expirado. Peça um novo código.';

// HMAC com o segredo do servidor: o código não pode ser descoberto pelo banco
const hashResetCode = (userId, code) => crypto.createHmac('sha256', process.env.JWT_SECRET).update(`${userId}:${code}`).digest('hex');

// @desc    Canais disponíveis para receber o código
// @route   GET /api/auth/recovery/options
// @access  Public
const getRecoveryOptions = asyncHandler(async (req, res) => {
    res.json({ success: true, data: notify.availableChannels() });
});

// @desc    Envia o código de recuperação
// @route   POST /api/auth/recovery/request
// @access  Public (CAPTCHA + limite por IP e por e-mail)
const requestRecovery = asyncHandler(async (req, res) => {
    const email = normalizeEmail(req.body.email);
    const channel = req.body.channel === 'whatsapp' ? 'whatsapp' : req.body.channel === 'email' ? 'email' : null;

    if (!email || email.length > LIMITS.email || !EMAIL_REGEX.test(email)) {
        res.status(400);
        throw new Error('Informe o e-mail da sua conta');
    }
    if (!channel) {
        res.status(400);
        throw new Error('Escolha onde quer receber o código: e-mail ou WhatsApp');
    }
    if (!notify.availableChannels()[channel]) {
        res.status(503);
        throw new Error(`O envio por ${channel === 'email' ? 'e-mail' : 'WhatsApp'} não está disponível no momento. Escolha a outra opção.`);
    }
    if (!(await verifyCaptcha(req.body.captchaToken, req.ip, 'recovery'))) {
        res.status(400);
        throw new Error('Confirme que você não é um robô e tente novamente.');
    }

    const user = await User.findOne({ email }).select('+resetCodeSentAt');
    // Admin só recupera pelo site se tiver 2FA ligado: depois de trocar a senha
    // ele ainda precisa do código do autenticador para entrar, então quem tomar
    // o e-mail do admin não chega ao painel. Admin sem 2FA: npm run create-admin.
    const eligible = user && (!user.isAdmin || user.totpEnabled) && user.status !== 'suspended'
        && !(user.resetCodeSentAt && Date.now() - user.resetCodeSentAt.getTime() < RESET_RESEND_SECONDS * 1000);

    if (eligible) {
        const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
        await User.updateOne({ _id: user._id }, {
            $set: {
                resetCodeHash: hashResetCode(user._id, code),
                resetCodeExpires: new Date(Date.now() + RESET_MINUTES * 60 * 1000),
                resetCodeAttempts: 0,
                resetCodeSentAt: new Date(),
            },
        });
        // Enviado sem esperar: o tempo de resposta não revela se a conta existe
        notify.sendRecoveryCode({ channel, user, code, minutes: RESET_MINUTES })
            .then(() => console.log(`[recuperação] código enviado por ${channel} para ${maskEmail(user.email)}`))
            .catch((error) => console.error(`[recuperação] falha ao enviar por ${channel} para ${maskEmail(user.email)}: ${error.message}`));
    } else if (user && user.isAdmin && !user.totpEnabled) {
        console.warn(`[recuperação] pedido para conta de admin SEM 2FA ${maskEmail(email)} ignorado (ative o 2FA no painel ou use npm run create-admin)`);
    }

    // Diagnóstico SÓ fora de produção (no computador): diz por que o código saiu
    // ou não. Em produção a resposta é sempre a mesma, para não revelar contas.
    let devInfo;
    if (process.env.NODE_ENV !== 'production') {
        if (!user) devInfo = 'Nenhuma conta cadastrada com esse e-mail: nada foi enviado.';
        else if (user.isAdmin && !user.totpEnabled) devInfo = 'Esta é uma conta de ADMINISTRADOR sem verificação em duas etapas (2FA): por segurança o código NÃO é enviado. Ative o 2FA no painel (Configurações → Segurança da conta) ou redefina a senha no terminal com: npm run create-admin -- <email>';
        else if (user.status === 'suspended') devInfo = 'Conta suspensa: nada foi enviado.';
        else if (!eligible) devInfo = 'Um código já foi enviado há menos de 1 minuto para esta conta. Use esse código ou aguarde para pedir outro.';
        else devInfo = `Código enviado por e-mail para ${maskEmail(user.email)}${notify.emailConfigured() ? '' : ' (SMTP não configurado: o código saiu só no console do backend)'}.`;
    }

    res.json({ success: true, message: RECOVERY_SENT, ...(devInfo ? { devInfo } : {}) });
});

// @desc    Confere o código e define a senha nova (já entra na conta)
// @route   POST /api/auth/recovery/reset
// @access  Public (limite por IP e por e-mail)
const resetPasswordWithCode = asyncHandler(async (req, res) => {
    const email = normalizeEmail(req.body.email);
    const code = typeof req.body.code === 'string' ? req.body.code.replace(/\D/g, '') : '';
    const { newPassword } = req.body;

    if (!email || code.length !== 6) {
        res.status(400);
        throw new Error('Informe o e-mail e o código de 6 dígitos');
    }

    const user = await User.findOne({ email }).select('+password +resetCodeHash +resetCodeExpires +resetCodeAttempts');
    if (!user || (user.isAdmin && !user.totpEnabled) || !user.resetCodeHash || !user.resetCodeExpires || user.resetCodeExpires < new Date()
        || user.resetCodeAttempts >= RESET_MAX_ATTEMPTS) {
        res.status(400);
        throw new Error(RESET_INVALID);
    }

    const expected = Buffer.from(user.resetCodeHash);
    const received = Buffer.from(hashResetCode(user._id, code));
    if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) {
        // Conta a tentativa de forma atômica; na 5ª o código deixa de valer
        const updated = await User.findOneAndUpdate(
            { _id: user._id },
            { $inc: { resetCodeAttempts: 1 } },
            { new: true }
        ).select('+resetCodeAttempts');
        const left = RESET_MAX_ATTEMPTS - (updated ? updated.resetCodeAttempts : RESET_MAX_ATTEMPTS);
        res.status(400);
        throw new Error(left > 0 ? `Código incorreto. Você ainda tem ${left} tentativa(s).` : RESET_INVALID);
    }

    if (typeof newPassword !== 'string') {
        res.status(400);
        throw new Error('Informe a nova senha');
    }
    const weak = checkPassword(newPassword, { min: LIMITS.passwordMin, email: user.email, name: user.name });
    if (weak) {
        res.status(400);
        throw new Error(weak);
    }

    user.password = newPassword; // hash + passwordChangedAt (derruba as sessões antigas)
    user.resetCodeHash = null;
    user.resetCodeExpires = null;
    user.resetCodeAttempts = 0;
    await user.save();
    await accountLock.success(user.email);
    audit('senha_recuperada', { user, req, status: 200, detail: 'código de recuperação' });

    // Admin NÃO entra direto: precisa fazer login com a senha nova + código do 2FA
    if (user.isAdmin) {
        return res.json({ success: true, needsLogin: true, message: 'Senha alterada! Entre com a nova senha e o código do aplicativo autenticador.' });
    }
    res.json({ success: true, message: 'Senha alterada! Você já está conectado.', data: userPayload(user) });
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

module.exports = {
    authUser, registerUser, logoutUser, getMyProfile, updateMyProfile, changeMyPassword,
    getRecoveryOptions, requestRecovery, resetPasswordWithCode, confirmEmailChange, cancelEmailChange,
};
