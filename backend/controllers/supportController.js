const asyncHandler = require('express-async-handler');
const crypto = require('crypto');
const mongoose = require('mongoose');
const SupportTicket = require('../models/SupportTicket');
const Raffle = require('../models/Raffle');
const { httpError, escapeRegex } = require('../utils/http');

const { SUBJECTS } = SupportTicket;
const { verifyCaptcha } = require('../utils/captcha');
const { audit } = require('../utils/audit');
const notify = require('../utils/notify');

const SUBJECT_LABELS = {
    pagamento: 'Pagamento / PIX',
    numeros: 'Meus números',
    sorteio: 'Sorteio e resultado',
    premio: 'Entrega do prêmio',
    conta: 'Cadastro e acesso à conta',
    sugestao: 'Sugestão ou elogio',
    outro: 'Outro assunto',
};
const STATUS_LABELS = { aberto: 'Aguardando resposta da equipe', respondido: 'Respondido', fechado: 'Encerrado' };

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MSG_MIN = 20;
const MSG_MAX = 500;
const REPLY_MAX = 2000;
// Sem letras/números parecidos (0/O, 1/I/L): fácil de digitar
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const clean = (v, max) => (typeof v === 'string' ? v.trim().replace(/[ \t]+/g, ' ').slice(0, max) : '');
const cleanText = (v, max) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim().slice(0, max + 1) : '');
const hashCode = (code) => crypto.createHash('sha256').update(String(code).toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');
const newCode = () => Array.from(crypto.randomBytes(8), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
const newProtocol = () => {
    const d = new Date();
    const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    return `AT-${ymd}-${crypto.randomInt(10000, 100000)}`;
};

// Formato visto pelo CLIENTE (sem dados internos da equipe)
const forCustomer = (t) => ({
    protocol: t.protocol,
    subject: t.subject,
    subjectLabel: SUBJECT_LABELS[t.subject],
    status: t.status,
    statusLabel: STATUS_LABELS[t.status],
    raffleTitle: t.raffleId && t.raffleId.title ? t.raffleId.title : null,
    createdAt: t.createdAt,
    lastMessageAt: t.lastMessageAt,
    messages: t.messages.map((m) => ({ from: m.from, text: m.text, at: m.at })),
});

// Formato visto pela EQUIPE (painel)
const forAdmin = (t) => ({
    id: t._id,
    protocol: t.protocol,
    name: t.name,
    socialName: t.socialName,
    phone: t.phone,
    email: t.email,
    customerId: t.userId ? String(t.userId._id || t.userId) : null,
    customerCode: t.userId && t.userId.sequentialId ? t.userId.getFormattedLeadId() : null,
    raffle: t.raffleId && t.raffleId.title ? { id: t.raffleId._id, title: t.raffleId.title } : null,
    subject: t.subject,
    subjectLabel: SUBJECT_LABELS[t.subject],
    status: t.status,
    statusLabel: STATUS_LABELS[t.status],
    createdAt: t.createdAt,
    lastMessageAt: t.lastMessageAt,
    messages: t.messages.map((m) => ({
        from: m.from, text: m.text, at: m.at,
        admin: m.adminId && m.adminId.name ? m.adminId.name : null,
    })),
});

// Valida o texto de uma mensagem
const checkText = (text, min, max) => {
    if (text.length < min) throw httpError(400, `A mensagem precisa ter pelo menos ${min} caracteres`);
    if (text.length > max) throw httpError(400, `A mensagem pode ter no máximo ${max} caracteres`);
};

// Localiza o atendimento do cliente: logado e dono do atendimento, OU protocolo + código
const findOwnTicket = async (req) => {
    const protocol = clean(req.body.protocol, 30).toUpperCase();
    if (!/^AT-\d{6}-\d{5}$/.test(protocol)) throw httpError(400, 'Protocolo inválido (formato AT-000000-00000)');
    const ticket = await SupportTicket.findOne({ protocol }).select('+accessCodeHash').populate('raffleId', 'title');
    const ownsByLogin = ticket && req.user && ticket.userId && String(ticket.userId) === String(req.user._id);
    if (ownsByLogin) return ticket;
    const code = clean(req.body.code, 20);
    const ok = ticket && code && crypto.timingSafeEqual(Buffer.from(hashCode(code)), Buffer.from(ticket.accessCodeHash));
    // Mesma mensagem para protocolo inexistente e código errado
    if (!ok) throw httpError(404, 'Protocolo ou código de acesso incorreto');
    return ticket;
};

// ===================== SITE (cliente) =====================

// @desc    Envia uma dúvida pelo "Fale conosco"
// @route   POST /api/support
// @access  Público (com CAPTCHA e limite por IP). Logado: o atendimento fica na conta.
const createTicket = asyncHandler(async (req, res) => {
    const name = clean(req.body.name, 101);
    const socialName = clean(req.body.socialName, 101);
    const email = clean(req.body.email, 255).toLowerCase();
    const phone = typeof req.body.phone === 'string' ? req.body.phone.replace(/\D/g, '') : '';
    const subject = typeof req.body.subject === 'string' ? req.body.subject : '';
    const message = cleanText(req.body.message, MSG_MAX);
    const raffleId = typeof req.body.raffleId === 'string' && req.body.raffleId ? req.body.raffleId : null;

    if (name.length < 3 || name.length > 100 || !/\s/.test(name) || /[<>]/.test(name)) {
        throw httpError(400, 'Informe seu nome e sobrenome');
    }
    if (socialName && (socialName.length > 100 || /[<>]/.test(socialName))) throw httpError(400, 'Nome social inválido');
    if (!email && !phone) throw httpError(400, 'Informe um telefone ou e-mail para receber a resposta');
    if (email && (email.length > 254 || !EMAIL_REGEX.test(email))) throw httpError(400, 'E-mail inválido');
    if (phone && (phone.length < 10 || phone.length > 11)) throw httpError(400, 'Telefone inválido (use DDD + número)');
    if (!SUBJECTS.includes(subject)) throw httpError(400, 'Selecione o assunto');
    checkText(message, MSG_MIN, MSG_MAX);

    let raffle = null;
    if (raffleId) {
        if (!mongoose.Types.ObjectId.isValid(raffleId)) throw httpError(400, 'Rifa inválida');
        raffle = await Raffle.findOne({ _id: raffleId, status: { $ne: 'draft' } }).select('_id title');
        if (!raffle) throw httpError(400, 'Rifa não encontrada');
    }

    // CAPTCHA por último: o token vale uma vez só (não é gasto com erro de digitação)
    if (!(await verifyCaptcha(req.body.captchaToken, req.ip, 'contact'))) {
        throw httpError(400, 'Confirme que você não é um robô e tente novamente.');
    }

    const code = newCode();
    let ticket;
    for (let attempt = 1; ; attempt += 1) {
        try {
            ticket = await SupportTicket.create({
                protocol: newProtocol(),
                accessCodeHash: hashCode(code),
                name, socialName, email, phone, subject,
                userId: req.user ? req.user._id : null,
                raffleId: raffle ? raffle._id : null,
                messages: [{ from: 'cliente', text: message }],
            });
            break;
        } catch (error) {
            if (error.code !== 11000 || attempt >= 5) throw error;
        }
    }

    res.status(201).json({
        success: true,
        message: 'Mensagem enviada! Nossa equipe vai responder em breve.',
        data: { protocol: ticket.protocol, accessCode: code },
    });
});

// @desc    Acompanhar um atendimento (protocolo + código, ou logado e dono)
// @route   POST /api/support/lookup   { protocol, code }
// @access  Público (com limite por IP)
const lookupTicket = asyncHandler(async (req, res) => {
    const ticket = await findOwnTicket(req);
    res.json({ success: true, data: forCustomer(ticket) });
});

// @desc    Cliente responde no próprio atendimento
// @route   POST /api/support/reply   { protocol, code?, text }
// @access  Público (com limite por IP)
const customerReply = asyncHandler(async (req, res) => {
    const ticket = await findOwnTicket(req);
    if (ticket.status === 'fechado') throw httpError(409, 'Este atendimento foi encerrado. Envie uma nova mensagem pelo Fale conosco.');
    const text = cleanText(req.body.text, MSG_MAX);
    checkText(text, 2, MSG_MAX);
    if (ticket.messages.length >= 50) throw httpError(409, 'Este atendimento atingiu o limite de mensagens. Abra um novo.');

    ticket.messages.push({ from: 'cliente', text });
    ticket.status = 'aberto';
    ticket.lastMessageAt = new Date();
    await ticket.save();
    res.json({ success: true, message: 'Resposta enviada', data: forCustomer(ticket) });
});

// @desc    Atendimentos do cliente logado
// @route   GET /api/support/mine
// @access  Private
const myTickets = asyncHandler(async (req, res) => {
    const tickets = await SupportTicket.find({ userId: req.user._id })
        .sort({ lastMessageAt: -1 }).limit(30).populate('raffleId', 'title');
    res.json({ success: true, data: tickets.map(forCustomer) });
});

// ===================== PAINEL (equipe) =====================

// @desc    Lista de atendimentos (com filtro e busca) + contadores
// @route   GET /api/admin/support?status=aberto&q=&page=1
// @access  Private/Admin
const adminList = asyncHandler(async (req, res) => {
    const status = ['aberto', 'respondido', 'fechado'].includes(req.query.status) ? req.query.status : null;
    const q = clean(req.query.q, 100);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = 20;

    const filter = {};
    if (status) filter.status = status;
    if (q) {
        const rx = new RegExp(escapeRegex(q), 'i');
        const digits = q.replace(/\D/g, '');
        filter.$or = [{ protocol: rx }, { name: rx }, { email: rx }, ...(digits.length >= 4 ? [{ phone: new RegExp(escapeRegex(digits)) }] : [])];
    }

    const [total, tickets, countsAgg] = await Promise.all([
        SupportTicket.countDocuments(filter),
        SupportTicket.find(filter).sort({ lastMessageAt: -1 }).skip((page - 1) * limit).limit(limit)
            .slice('messages', -1)
            .populate('raffleId', 'title').populate('userId', 'sequentialId'),
        SupportTicket.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    ]);
    const counts = { aberto: 0, respondido: 0, fechado: 0 };
    countsAgg.forEach((c) => { counts[c._id] = c.n; });

    res.json({
        success: true,
        counts,
        page,
        pages: Math.max(1, Math.ceil(total / limit)),
        data: tickets.map((t) => {
            const f = forAdmin(t);
            const last = f.messages[f.messages.length - 1];
            return { ...f, messages: undefined, lastPreview: last ? last.text.slice(0, 140) : '', lastFrom: last ? last.from : null };
        }),
    });
});

const loadAdminTicket = async (req) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) throw httpError(400, 'Atendimento inválido');
    const t = await SupportTicket.findById(req.params.id)
        .populate('raffleId', 'title').populate('userId', 'sequentialId').populate('messages.adminId', 'name');
    if (!t) throw httpError(404, 'Atendimento não encontrado');
    return t;
};

// @desc    Um atendimento com a conversa completa
// @route   GET /api/admin/support/:id
const adminGet = asyncHandler(async (req, res) => {
    const t = await loadAdminTicket(req);
    audit('atendimento_aberto', { user: req.user, req, status: 200, detail: t.protocol });
    res.json({ success: true, data: forAdmin(t) });
});

// @desc    Equipe responde (opcionalmente já encerra)
// @route   POST /api/admin/support/:id/reply   { text, close }
const adminReply = asyncHandler(async (req, res) => {
    const t = await loadAdminTicket(req);
    const text = cleanText(req.body.text, REPLY_MAX);
    checkText(text, 2, REPLY_MAX);
    if (t.messages.length >= 50) throw httpError(409, 'Limite de mensagens neste atendimento');
    t.messages.push({ from: 'equipe', text, adminId: req.user._id });
    t.status = req.body.close === true ? 'fechado' : 'respondido';
    t.lastMessageAt = new Date();
    await t.save();
    await t.populate('messages.adminId', 'name');

    // A resposta também vai para o e-mail que o cliente informou no atendimento.
    // Se o e-mail falhar, a resposta continua salva (o cliente vê no site).
    let emailNote;
    let emailSent = false;
    if (!t.email) {
        emailNote = 'O cliente não informou e-mail: avise pelo WhatsApp.';
    } else {
        try {
            await notify.sendSupportReply({
                to: t.email,
                name: t.socialName || t.name,
                protocol: t.protocol,
                subjectLabel: SUBJECT_LABELS[t.subject],
                text,
                closed: t.status === 'fechado',
            });
            emailSent = true;
            emailNote = `E-mail enviado para ${t.email}.`;
        } catch (error) {
            console.error(`[atendimento] falha ao enviar a resposta de ${t.protocol} por e-mail: ${error.message}`);
            emailNote = 'Não foi possível enviar o e-mail (a resposta ficou salva no site). Avise pelo WhatsApp se precisar.';
        }
    }

    const base = t.status === 'fechado' ? 'Resposta enviada e atendimento encerrado.' : 'Resposta enviada.';
    res.json({ success: true, message: `${base} ${emailNote}`, emailSent, data: forAdmin(t) });
});

// @desc    Encerrar / reabrir
// @route   PATCH /api/admin/support/:id   { status: 'fechado' | 'aberto' }
const adminSetStatus = asyncHandler(async (req, res) => {
    const t = await loadAdminTicket(req);
    if (!['fechado', 'aberto'].includes(req.body.status)) throw httpError(400, 'Situação inválida');
    t.status = req.body.status;
    await t.save();
    res.json({ success: true, message: t.status === 'fechado' ? 'Atendimento encerrado' : 'Atendimento reaberto', data: forAdmin(t) });
});

module.exports = {
    createTicket, lookupTicket, customerReply, myTickets,
    adminList, adminGet, adminReply, adminSetStatus,
};
