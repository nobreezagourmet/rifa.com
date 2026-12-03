const jwt = require('jsonwebtoken');
const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const { raiseAlert } = require('../utils/securityAlert');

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
        // Token vencido é normal. Assinatura errada / algoritmo trocado ("none") /
        // formato adulterado = alguém mexeu no token para tentar entrar.
        if (error.name !== 'TokenExpiredError') {
            raiseAlert('token_forjado', {
                req,
                detail: `${error.message} (se o JWT_SECRET foi trocado agora, os logins antigos também caem aqui)`,
            });
        }
        res.status(401);
        throw new Error(error.name === 'TokenExpiredError'
            ? 'Sessão expirada. Faça login novamente.'
            : 'Não autorizado: token inválido');
    }

    const user = await User.findById(decoded.id);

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
    // Usuário clicou em "Sair" (ou ativou o 2FA): tokens anteriores não valem mais
    if (user.tokensValidAfter && decoded.iat * 1000 < user.tokensValidAfter.getTime()) {
        res.status(401);
        throw new Error('Sessão encerrada. Faça login novamente.');
    }

    req.user = user;
    // De onde veio o login (painel ou site) e se passou pelo 2FA
    req.auth = { scope: decoded.scope || null, mfa: decoded.mfa === true };
    next();
});

// 2FA obrigatório para admins: padrão LIGADO em produção (REQUIRE_ADMIN_2FA=false desliga).
const require2fa = () => (process.env.REQUIRE_ADMIN_2FA
    ? process.env.REQUIRE_ADMIN_2FA === 'true'
    : process.env.NODE_ENV === 'production');

// Deve ser usado sempre DEPOIS de `protect`.
const admin = (req, res, next) => {
    if (!req.user || !req.user.isAdmin) {
        raiseAlert('acesso_admin_negado', { req, user: req.user });
        res.status(403);
        throw new Error('Acesso restrito a administradores');
    }
    // Só o login feito PELO PAINEL abre a API do painel. Um login de admin feito no
    // site do cliente (guardado no navegador do site) não serve aqui: se vazar, não
    // dá acesso aos dados dos clientes.
    const scope = req.auth && req.auth.scope;
    if (scope !== 'admin') {
        if (scope === 'site') raiseAlert('token_admin_fora_do_painel', { req, user: req.user });
        res.status(401);
        throw new Error('Entre pelo painel administrativo para continuar.');
    }
    // Conta com 2FA: o login precisa ter passado pelo código do autenticador
    if (req.user.totpEnabled && !req.auth.mfa) {
        res.status(401);
        throw new Error('Entre de novo com a senha e o código do autenticador.');
    }
    // Sem 2FA ativo, o admin só consegue acessar a configuração do próprio 2FA
    if (require2fa() && !req.user.totpEnabled && !req.originalUrl.startsWith('/api/admin/2fa')) {
        return res.status(403).json({
            success: false,
            needs2faSetup: true,
            message: 'Ative a verificação em duas etapas para usar o painel.',
        });
    }
    return next();
};

// Login opcional: com token válido preenche req.user; sem token (ou token
// inválido/expirado) segue como visitante — nunca bloqueia a requisição.
const optionalAuth = (req, res, next) => {
    if (!(req.headers.authorization || '').startsWith('Bearer ')) return next();
    return protect(req, res, (err) => {
        if (err) {
            req.user = undefined;
            res.statusCode = 200;
        }
        next();
    });
};

module.exports = { protect, admin, optionalAuth, require2fa };
