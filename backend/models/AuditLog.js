const mongoose = require('mongoose');

// Registro de auditoria: quem fez o quê, quando e de onde.
// Fica no banco (os logs do Render são apagados) e expira sozinho após 1 ano.
const auditLogSchema = mongoose.Schema({
    at: { type: Date, default: Date.now },
    action: { type: String, required: true }, // ex.: 'login', 'login_falhou', 'POST /api/admin/create-raffle'
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    email: { type: String, default: '' },
    ip: { type: String, default: '' },
    status: { type: Number, default: null },
    detail: { type: String, default: '' },
}, {
    versionKey: false,
});

auditLogSchema.index({ at: 1 }, { expireAfterSeconds: 365 * 24 * 60 * 60 });
auditLogSchema.index({ email: 1, at: -1 });

module.exports = mongoose.model('AuditLog', auditLogSchema);
