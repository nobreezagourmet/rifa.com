// Envio de mensagens ao cliente (por enquanto: código de recuperação de conta).
//
// E-mail: SMTP (Gmail com "senha de app", Hostinger, Zoho, Brevo, etc.)
//   SMTP_HOST, SMTP_PORT (465 = SSL, 587 = STARTTLS), SMTP_USER, SMTP_PASS, SMTP_FROM
//
// WhatsApp: WHATSAPP_PROVIDER = zapi | evolution
//   Z-API:     ZAPI_INSTANCE_ID, ZAPI_TOKEN, ZAPI_CLIENT_TOKEN
//   Evolution: EVOLUTION_API_URL, EVOLUTION_API_KEY, EVOLUTION_INSTANCE
//
// Sem configuração, FORA de produção a mensagem é só escrita no console do
// backend (para testar no computador). Em produção, o canal fica indisponível.
const nodemailer = require('nodemailer');
const { maskEmail } = require('./mask');

const isProduction = () => process.env.NODE_ENV === 'production';

const emailConfigured = () => Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

const whatsappProvider = () => {
    const provider = String(process.env.WHATSAPP_PROVIDER || '').toLowerCase();
    if (provider === 'zapi' && process.env.ZAPI_INSTANCE_ID && process.env.ZAPI_TOKEN) return 'zapi';
    if (provider === 'evolution' && process.env.EVOLUTION_API_URL && process.env.EVOLUTION_API_KEY && process.env.EVOLUTION_INSTANCE) return 'evolution';
    return null;
};

// Canais que o site pode oferecer agora. O WhatsApp só aparece quando um
// serviço (Z-API/Evolution) estiver configurado; o e-mail, fora de produção,
// funciona mesmo sem SMTP (o código sai no console do backend).
const availableChannels = () => ({
    email: emailConfigured() || !isProduction(),
    whatsapp: Boolean(whatsappProvider()),
});

const unavailable = (channel) => Object.assign(new Error(`Envio por ${channel} não configurado`), { status: 503 });

let transporter = null;
const getTransporter = () => {
    if (!transporter) {
        const port = Number(process.env.SMTP_PORT) || 587;
        transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port,
            secure: port === 465,
            requireTLS: port !== 465,
            auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
            connectionTimeout: 15000,
            greetingTimeout: 15000,
            socketTimeout: 20000,
        });
    }
    return transporter;
};

const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const sendEmail = async ({ to, subject, text, html }) => {
    if (!emailConfigured()) {
        if (isProduction()) throw unavailable('e-mail');
        console.log(`\n[e-mail SIMULADO para ${maskEmail(to)}] ${subject}\n${text}\n`);
        return;
    }
    await getTransporter().sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to,
        subject,
        text,
        html,
    });
};

// Telefone salvo só com dígitos (DDD + número) → formato internacional do Brasil
const toWhatsappNumber = (phone) => {
    const digits = String(phone || '').replace(/\D/g, '');
    return digits.startsWith('55') && digits.length >= 12 ? digits : `55${digits}`;
};

const sendWhatsapp = async ({ phone, text }) => {
    const number = toWhatsappNumber(phone);
    const provider = whatsappProvider();
    if (!provider) {
        if (isProduction()) throw unavailable('WhatsApp');
        console.log(`\n[WhatsApp SIMULADO para ***${number.slice(-4)}]\n${text}\n`);
        return;
    }

    let url;
    let headers;
    let body;
    if (provider === 'zapi') {
        url = `https://api.z-api.io/instances/${encodeURIComponent(process.env.ZAPI_INSTANCE_ID)}/token/${encodeURIComponent(process.env.ZAPI_TOKEN)}/send-text`;
        headers = { 'Content-Type': 'application/json', ...(process.env.ZAPI_CLIENT_TOKEN ? { 'Client-Token': process.env.ZAPI_CLIENT_TOKEN } : {}) };
        body = { phone: number, message: text };
    } else {
        url = `${process.env.EVOLUTION_API_URL.replace(/\/+$/, '')}/message/sendText/${encodeURIComponent(process.env.EVOLUTION_INSTANCE)}`;
        headers = { 'Content-Type': 'application/json', apikey: process.env.EVOLUTION_API_KEY };
        body = { number, text };
    }

    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    if (!response.ok) {
        const detail = (await response.text().catch(() => '')).slice(0, 200);
        throw new Error(`WhatsApp (${provider}) respondeu ${response.status}: ${detail}`);
    }
};

const siteName = () => process.env.SITE_NAME || 'Cota Aki';

// Código de recuperação de conta, pelo canal escolhido
const sendRecoveryCode = async ({ channel, user, code, minutes }) => {
    const intro = `Seu código para recuperar a conta no ${siteName()} é: ${code}`;
    const warn = `Ele vale por ${minutes} minutos. Se não foi você que pediu, ignore esta mensagem: sua senha continua a mesma. Nunca passe este código para ninguém.`;

    if (channel === 'whatsapp') {
        await sendWhatsapp({ phone: user.phone, text: `*${siteName()}*\n\n${intro}\n\n${warn}` });
        return;
    }
    await sendEmail({
        to: user.email,
        subject: `${code} é o seu código de recuperação — ${siteName()}`,
        text: `Olá, ${user.name}.\n\n${intro}\n\n${warn}`,
        html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#111827">
  <p>Olá, ${escapeHtml(user.name)}.</p>
  <p>Seu código para recuperar a conta no <b>${escapeHtml(siteName())}</b> é:</p>
  <p style="font-size:32px;font-weight:bold;letter-spacing:6px;background:#ecfdf5;color:#065f46;text-align:center;padding:16px;border-radius:12px">${code}</p>
  <p style="color:#6b7280;font-size:14px">${escapeHtml(warn)}</p>
</div>`,
    });
};

const codeEmailHtml = (name, lines, code, warn) => `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#111827">
  <p>Olá, ${escapeHtml(name)}.</p>
  ${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('\n  ')}
  ${code ? `<p style="font-size:32px;font-weight:bold;letter-spacing:6px;background:#ecfdf5;color:#065f46;text-align:center;padding:16px;border-radius:12px">${code}</p>` : ''}
  <p style="color:#6b7280;font-size:14px">${escapeHtml(warn)}</p>
</div>`;

// Troca de e-mail: código enviado para o e-mail NOVO (confirma que ele é do cliente)
const sendEmailChangeCode = async ({ to, name, code, minutes }) => {
    const line = `Para confirmar ${to} como o novo e-mail da sua conta no ${siteName()}, use o código:`;
    const warn = `Ele vale por ${minutes} minutos. Se não foi você que pediu, ignore esta mensagem: nada muda na conta.`;
    await sendEmail({
        to,
        subject: `${code} é o seu código para confirmar o novo e-mail — ${siteName()}`,
        text: `Olá, ${name}.\n\n${line} ${code}\n\n${warn}`,
        html: codeEmailHtml(name, [line], code, warn),
    });
};

// Troca de e-mail concluída: aviso para o e-mail ANTIGO (se não foi o dono, ele fica sabendo)
const sendEmailChangedNotice = async ({ to, name, newEmail }) => {
    const line = `O e-mail da sua conta no ${siteName()} foi alterado para ${newEmail}. A partir de agora, use o novo e-mail para entrar.`;
    const warn = 'Se não foi você, responda pelo "Fale conosco" do site o quanto antes para recuperarmos a sua conta.';
    await sendEmail({
        to,
        subject: `O e-mail da sua conta foi alterado — ${siteName()}`,
        text: `Olá, ${name}.\n\n${line}\n\n${warn}`,
        html: codeEmailHtml(name, [line], null, warn),
    });
};

// Senha trocada: aviso para o dono da conta (se não foi ele, age na hora)
const sendPasswordChangedNotice = async ({ to, name, how }) => {
    const when = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const line = `A senha da sua conta no ${siteName()} foi alterada em ${when} (${how}).`;
    const warn = 'Se não foi você, use "Esqueci minha senha" agora mesmo e fale com a nossa equipe pelo "Fale conosco".';
    await sendEmail({
        to,
        subject: `Sua senha foi alterada — ${siteName()}`,
        text: `Olá, ${name}.\n\n${line}\n\n${warn}`,
        html: codeEmailHtml(name, [line], null, warn),
    });
};

const SEVERITY_LABEL = { critico: 'CRÍTICO', alto: 'ALTO', medio: 'MÉDIO', baixo: 'BAIXO' };

// Alarme de segurança crítico: e-mail para o(s) administrador(es)
const sendSecurityAlert = async ({ to, alert }) => {
    const when = new Date(alert.lastAt || Date.now()).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const rows = [
        ['Gravidade', SEVERITY_LABEL[alert.severity] || alert.severity],
        ['Quando', when],
        ['IP de origem', alert.ip || '—'],
        ['Conta envolvida', alert.email || '—'],
        ['Rota', `${alert.method || ''} ${alert.path || ''}`.trim() || '—'],
        ['Detalhe', alert.detail || '—'],
    ];
    const text = `ALARME DE SEGURANÇA — ${alert.title}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nAbra o painel administrativo → Segurança para ver e marcar como visto.`;
    await sendEmail({
        to: to.join(', '),
        subject: `🚨 Alarme de segurança: ${alert.title} — ${siteName()}`,
        text,
        html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#111827">
  <p style="background:#b91c1c;color:#fff;font-weight:bold;padding:12px 16px;border-radius:10px;margin:0 0 16px">🚨 ALARME DE SEGURANÇA — ${escapeHtml(alert.title)}</p>
  <table style="border-collapse:collapse;width:100%;font-size:14px">
    ${rows.map(([k, v]) => `<tr><td style="padding:6px 8px;color:#6b7280;white-space:nowrap;vertical-align:top">${escapeHtml(k)}</td><td style="padding:6px 8px;word-break:break-all">${escapeHtml(v)}</td></tr>`).join('\n    ')}
  </table>
  <p style="color:#6b7280;font-size:13px;margin-top:16px">Abra o painel administrativo → <b>Segurança</b> para ver todos os detalhes e marcar como visto.</p>
</div>`,
    });
};

module.exports = {
    availableChannels, sendRecoveryCode, sendEmailChangeCode, sendEmailChangedNotice,
    sendPasswordChangedNotice, sendSecurityAlert,
    emailConfigured, whatsappProvider,
};
