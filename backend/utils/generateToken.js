const jwt = require('jsonwebtoken');

// Clientes: JWT_EXPIRES_IN (padrão 2 dias): o login fica salvo no navegador, onde um
// eventual XSS conseguiria lê-lo — quanto menor a validade, menor o estrago.
// Administradores: ADMIN_JWT_EXPIRES_IN (padrão 12 horas) — um token de admin
// roubado dá acesso aos dados de todos os clientes, então vive bem menos.
//
// scope: 'admin' = login feito pelo PAINEL (único que abre a API do painel);
//        'site'  = login feito no site do cliente (mesmo que a conta seja de admin).
// mfa:   true quando o login passou pelo código do autenticador (2FA).
const generateToken = (id, { isAdmin = false, scope = 'site', mfa = false } = {}) => {
    const expiresIn = isAdmin
        ? (process.env.ADMIN_JWT_EXPIRES_IN || '12h')
        : (process.env.JWT_EXPIRES_IN || '2d');
    const panelScope = isAdmin && scope === 'admin' ? 'admin' : 'site';
    return jwt.sign({ id, isAdmin: Boolean(isAdmin), scope: panelScope, mfa: Boolean(mfa) }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn });
};

module.exports = generateToken;
