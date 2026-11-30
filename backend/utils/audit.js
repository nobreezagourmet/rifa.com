const AuditLog = require('../models/AuditLog');
const { maskEmail } = require('./mask');

// Grava um evento de auditoria sem nunca derrubar a requisição se o banco falhar.
const audit = (action, { user = null, email = '', req = null, status = null, detail = '' } = {}) => {
    const entry = {
        action,
        userId: user ? user._id : null,
        email: (user && user.email) || email || '',
        ip: req ? req.ip : '',
        status,
        detail: String(detail || '').slice(0, 500),
    };
    // No log do servidor o e-mail vai mascarado; o registro completo fica só no banco (AuditLog)
    console.log(`[auditoria] ${maskEmail(entry.email) || '-'} ${action}${status ? ` → ${status}` : ''} (${entry.ip})${entry.detail ? ` ${entry.detail}` : ''}`);
    AuditLog.create(entry).catch((error) => console.error('[auditoria] falha ao gravar:', error.message));
};

module.exports = { audit };
