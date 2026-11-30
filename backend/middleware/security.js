// Proteções HTTP sem dependências externas:
//  - headers de segurança (equivalente ao essencial do helmet)
//  - limite de requisições por janela de tempo (contra força bruta e robôs)

const isProduction = () => process.env.NODE_ENV === 'production';

// ---------- Headers de segurança ----------
const securityHeaders = (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff'); // navegador não "adivinha" o tipo do arquivo
    res.setHeader('X-Frame-Options', 'DENY'); // impede o site de ser embutido em iframe (clickjacking)
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (isProduction()) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    // Respostas da API nunca devem ficar em cache de proxy/navegador (contêm dados pessoais)
    if (req.originalUrl.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store');
    }
    next();
};

// CSP do painel admin: só executa scripts do PRÓPRIO servidor (/admin.js).
// Nenhum script inline nem de terceiros (o CSS do Tailwind é compilado em /admin.css).
const ADMIN_CSP = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com",
    "font-src 'self' https://cdnjs.cloudflare.com data:",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
].join('; ');

const adminCsp = (req, res, next) => {
    res.setHeader('Content-Security-Policy', ADMIN_CSP);
    next();
};

// Arquivos enviados são servidos como conteúdo inerte: mesmo que alguém
// consiga subir um arquivo malicioso, ele não executa script nenhum.
const uploadsCsp = (req, res, next) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin'); // o site (outro domínio) precisa exibir as imagens
    next();
};

// ---------- Limite de requisições ----------
// Contador em memória por chave (ex.: IP, IP+e-mail). Suficiente para um único
// servidor (Render). Se um dia houver várias instâncias, trocar por Redis.
const buckets = new Map();

setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(key);
    }
}, 60 * 1000).unref();

/**
 * @param {object} opts
 * @param {string} opts.name     nome do limite (separa contadores de rotas diferentes)
 * @param {number} opts.windowMs janela de tempo
 * @param {number} opts.max      máximo de requisições na janela
 * @param {(req) => string} [opts.key] chave extra além do IP (ex.: e-mail)
 * @param {string} opts.message  mensagem de erro
 */
const rateLimit = ({ name, windowMs, max, key, message }) => (req, res, next) => {
    const extra = key ? key(req) : '';
    const id = `${name}|${req.ip}|${extra}`;
    const now = Date.now();

    let bucket = buckets.get(id);
    if (!bucket || bucket.resetAt <= now) {
        bucket = { count: 0, resetAt: now + windowMs };
        buckets.set(id, bucket);
    }
    bucket.count += 1;

    if (bucket.count > max) {
        const retryAfter = Math.ceil((bucket.resetAt - now) / 1000);
        res.setHeader('Retry-After', String(retryAfter));
        console.warn(`[rate-limit] ${name} bloqueado: ${req.ip}${extra ? ` (${extra})` : ''}`);
        return res.status(429).json({
            success: false,
            message: `${message} Tente novamente em ${Math.ceil(retryAfter / 60)} minuto(s).`,
        });
    }
    next();
};

// ---------- Bloqueio de conta por senhas erradas (de qualquer IP) ----------
// Pega ataques distribuídos (botnet com milhares de IPs) contra UMA conta.
// Conta só falhas; um login certo zera o contador.
const FAIL_WINDOW_MS = 30 * 60 * 1000;
const FAIL_MAX = 15;
const failures = new Map();

setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of failures) {
        if (entry.resetAt <= now) failures.delete(key);
    }
}, 60 * 1000).unref();

const accountLock = {
    // Segundos restantes de bloqueio (0 = liberado)
    remaining(email) {
        const entry = failures.get(email);
        if (!entry || entry.resetAt <= Date.now() || entry.count < FAIL_MAX) return 0;
        return Math.ceil((entry.resetAt - Date.now()) / 1000);
    },
    fail(email) {
        const now = Date.now();
        let entry = failures.get(email);
        if (!entry || entry.resetAt <= now) {
            entry = { count: 0, resetAt: now + FAIL_WINDOW_MS };
            failures.set(email, entry);
        }
        entry.count += 1;
        if (entry.count === FAIL_MAX) console.warn(`[segurança] conta ${email} bloqueada por ${FAIL_MAX} senhas erradas`);
    },
    success(email) {
        failures.delete(email);
    },
};

const MIN = 60 * 1000;
const emailKey = (req) => (typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : '');

const limits = {
    // Força bruta numa conta específica: 8 tentativas a cada 15 min por IP+e-mail
    loginPerAccount: rateLimit({ name: 'login-conta', windowMs: 15 * MIN, max: 8, key: emailKey, message: 'Muitas tentativas de login para este e-mail.' }),
    // Varredura de muitas contas a partir do mesmo IP
    loginPerIp: rateLimit({ name: 'login-ip', windowMs: 15 * MIN, max: 40, message: 'Muitas tentativas de login.' }),
    // Criação de contas em massa
    register: rateLimit({ name: 'cadastro', windowMs: 60 * MIN, max: 10, message: 'Muitos cadastros feitos a partir desta conexão.' }),
    // Pedidos/reservas: impede robôs de travar as cotas
    createOrder: rateLimit({ name: 'pedido', windowMs: 10 * MIN, max: 15, message: 'Muitos pedidos em pouco tempo.' }),
    // Limite geral da API (por IP)
    api: rateLimit({ name: 'api', windowMs: 1 * MIN, max: 300, message: 'Muitas requisições.' }),
};

module.exports = { securityHeaders, adminCsp, uploadsCsp, rateLimit, limits, accountLock };
