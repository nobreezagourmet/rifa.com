const path = require('path');
const dotenv = require('dotenv');

// Carregar variáveis de ambiente antes de qualquer outro módulo
dotenv.config();

const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const connectDB = require('./config/db');
const { configureUploads } = require('./middleware/uploadMiddleware');
const userRoutes = require('./routes/userRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const adminRoutes = require('./routes/adminRoutes');
const raffleRoutes = require('./routes/raffleRoutes');
const leadRoutes = require('./routes/leadRoutes');
const customerRoutes = require('./routes/customerRoutes');
const { getSiteSettings } = require('./controllers/settingsController');
const { securityHeaders, adminCsp, limits } = require('./middleware/security');
const { startReservationJanitor } = require('./services/reservationService');

for (const name of ['MONGO_URI', 'JWT_SECRET']) {
    if (!process.env[name]) {
        console.error(`❌ FATAL: variável de ambiente ${name} não definida`);
        process.exit(1);
    }
}

// Segredo curto = token de login falsificável por força bruta (offline).
// Em produção o servidor se recusa a subir com segredo fraco.
const weakSecrets = [
    ['JWT_SECRET', 32],
    ['XFLOW_WEBHOOK_SECRET', 16],
].filter(([name, min]) => process.env[name] && process.env[name].length < min);
for (const [name, min] of weakSecrets) {
    const msg = `${name} tem menos de ${min} caracteres. Gere um novo: node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`;
    if (process.env.NODE_ENV === 'production') {
        console.error(`❌ FATAL: ${msg}`);
        process.exit(1);
    }
    console.warn(`⚠️  ${msg}`);
}

const isProduction = process.env.NODE_ENV === 'production';
const app = express();

// O Render (e a maioria dos hosts) fica atrás de um proxy: necessário para
// req.protocol === 'https' e para montar URLs públicas corretas.
// Quantos proxies confiáveis existem na frente do servidor (Render = 1).
// Errar este valor deixa um atacante falsificar o IP e driblar os limites de tentativas.
app.set('trust proxy', /^d+$/.test(process.env.TRUST_PROXY || '') ? Number(process.env.TRUST_PROXY) : 1);
// Query string "simples": ?a[b]=1 não vira objeto (bloqueia injeção de operadores via URL)
app.set('query parser', 'simple');
app.disable('x-powered-by');
app.use(securityHeaders);

// ---------- CORS ----------
const DEFAULT_ORIGINS = [
    'http://localhost:3000',
    'http://localhost:5000',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:5000',
    'https://ddevs-86w2.onrender.com',
    'https://dark-fawn-phi.vercel.app',
    'https://ddevss.vercel.app',
    'https://devsss-five.vercel.app',
];
const allowedOrigins = new Set(
    (process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',') : DEFAULT_ORIGINS)
        .map((o) => o.trim().replace(/\/+$/, ''))
        .filter(Boolean)
);
if (process.env.PUBLIC_URL) allowedOrigins.add(process.env.PUBLIC_URL.replace(/\/+$/, ''));

app.use(cors({
    // Requisições sem Origin (curl, webhooks, mesmo domínio) são permitidas.
    origin: (origin, callback) => callback(null, !origin || allowedOrigins.has(origin)),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
}));

// ---------- Body parsing ----------
// O corpo bruto é guardado para validar a assinatura do webhook de pagamento.
app.use(express.json({
    limit: '200kb',
    verify: (req, res, buf) => {
        if (req.originalUrl.startsWith('/api/payment/webhook')) {
            req.rawBody = buf;
        }
    },
}));
app.use(express.urlencoded({ limit: '100kb', extended: false }));

// ---------- Log enxuto (nunca registra corpo nem headers: contêm senhas e tokens) ----------
app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
        console.log(`${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${Date.now() - start}ms`);
    });
    next();
});

// ---------- API ----------
// Limite geral por IP (o webhook do gateway fica de fora)
app.use('/api', (req, res, next) => (req.path.startsWith('/payment/webhook') ? next() : limits.api(req, res, next)));
app.get('/api/health', (req, res) => {
    const dbOk = mongoose.connection.readyState === 1;
    res.status(dbOk ? 200 : 503).json({ success: dbOk, status: dbOk ? 'ok' : 'degraded', database: dbOk });
});

// Registro de auditoria: toda ação de administrador que altera dados
app.use(['/api/admin', '/api/raffles'], (req, res, next) => {
    if (req.method !== 'GET') {
        res.on('finish', () => {
            if (req.user && req.user.isAdmin) {
                console.log(`[auditoria] ${req.user.email} ${req.method} ${req.originalUrl.split('?')[0]} → ${res.statusCode} (${req.ip})`);
            }
        });
    }
    next();
});

app.use('/api/auth', userRoutes);
app.use('/api/payment', paymentRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/raffles', raffleRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/customers', customerRoutes);
app.get('/api/settings', getSiteSettings);

app.use('/api', (req, res) => {
    res.status(404).json({ success: false, message: 'Rota da API não encontrada' });
});

// ---------- Arquivos públicos ----------
// Somente /uploads e a pasta public/ são servidos. (Antes a pasta inteira do
// backend era pública, expondo código-fonte e credenciais.)
configureUploads(app);

const publicDir = path.join(__dirname, 'public');
const adminPanel = path.join(publicDir, 'index-unificado.html');

app.get(['/', '/admin', '/admin.html', '/admin-panel.html', '/admin-painel'], adminCsp, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(adminPanel);
});
app.use(adminCsp, express.static(publicDir, { index: false, dotfiles: 'deny' }));

app.use((req, res) => {
    res.status(404).json({ success: false, message: 'Não encontrado' });
});

// ---------- Tratamento de erros ----------
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
    let status = err.status || err.statusCode || (res.statusCode >= 400 ? res.statusCode : 500);
    let message = err.message || 'Erro interno do servidor';

    if (err.name === 'ValidationError') {
        status = 400;
        message = Object.values(err.errors).map((e) => e.message).join(', ');
    } else if (err.name === 'CastError') {
        status = 400;
        message = 'Identificador inválido';
    } else if (err.code === 11000) {
        status = 409;
        message = `Registro duplicado: ${Object.keys(err.keyValue || {}).join(', ')}`;
    } else if (err.code === 'LIMIT_FILE_SIZE') {
        status = 400;
        message = 'Arquivo muito grande. Tamanho máximo: 10MB';
    } else if (err.type === 'entity.parse.failed') {
        status = 400;
        message = 'JSON inválido no corpo da requisição';
    }

    if (status >= 500) {
        console.error(`💥 ${req.method} ${req.originalUrl}:`, err);
        if (isProduction && !err.status) message = 'Erro interno do servidor';
    }

    res.status(status).json({ success: false, message });
});

// ---------- Inicialização ----------
const PORT = process.env.PORT || 5000;
let server;

process.on('unhandledRejection', (reason) => {
    console.error('❌ UNHANDLED REJECTION:', reason);
    process.exit(1);
});

process.on('uncaughtException', (error) => {
    console.error('❌ UNCAUGHT EXCEPTION:', error);
    process.exit(1);
});

const shutdown = (signal) => {
    console.log(`🔄 ${signal} recebido. Encerrando...`);
    const finish = () => mongoose.connection.close(false).finally(() => process.exit(0));
    if (server) server.close(finish); else finish();
    setTimeout(() => process.exit(0), 10000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

if (require.main === module) {
    connectDB().then(() => {
        startReservationJanitor();
        server = app.listen(PORT, () => {
            console.log(`✅ Servidor rodando na porta ${PORT} (${process.env.NODE_ENV || 'development'})`);
        });
    });
}

module.exports = app;
