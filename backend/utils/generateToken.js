const jwt = require('jsonwebtoken');

// Clientes: JWT_EXPIRES_IN (padrão 2 dias): o login fica salvo no navegador, onde um
// eventual XSS conseguiria lê-lo — quanto menor a validade, menor o estrago.
// Administradores: ADMIN_JWT_EXPIRES_IN (padrão 12 horas) — um token de admin
// roubado dá acesso aos dados de todos os clientes, então vive bem menos.
const generateToken = (id, isAdmin) => {
    const expiresIn = isAdmin
        ? (process.env.ADMIN_JWT_EXPIRES_IN || '12h')
        : (process.env.JWT_EXPIRES_IN || '2d');
    return jwt.sign({ id, isAdmin }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn });
};

module.exports = generateToken;
