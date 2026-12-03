const mongoose = require('mongoose');

// Alarme de segurança: tentativa de ataque que o sistema detectou (e bloqueou).
// O painel mostra em vermelho e toca um alarme nos casos "crítico" e "alto".
// O mesmo ataque, do mesmo IP, repetido em poucos minutos vira um contador no
// mesmo alarme (não enche o banco). Expira sozinho depois de 180 dias.
const SEVERITIES = ['critico', 'alto', 'medio', 'baixo'];

const securityAlertSchema = mongoose.Schema({
    // Primeira e última ocorrência
    at: { type: Date, default: Date.now },
    lastAt: { type: Date, default: Date.now },
    type: { type: String, required: true },
    severity: { type: String, enum: SEVERITIES, required: true },
    title: { type: String, required: true },
    // Trecho do que foi enviado (texto puro: o painel escapa antes de mostrar)
    detail: { type: String, default: '' },
    count: { type: Number, default: 1 },
    ip: { type: String, default: '' },
    method: { type: String, default: '' },
    path: { type: String, default: '' },
    userAgent: { type: String, default: '' },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    email: { type: String, default: '' },
    // Agrupa repetições (hash de tipo + IP + conta)
    key: { type: String, required: true },
    // Gravidade subiu depois de criado (ex.: 3 códigos 2FA errados): o painel toca de novo
    escalatedAt: { type: Date, default: null },
    // "Marcar como visto" no painel
    ackAt: { type: Date, default: null },
    ackBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // Observação automática (ex.: "logo depois o login deu certo do mesmo IP")
    note: { type: String, default: '' },
}, {
    versionKey: false,
});

securityAlertSchema.index({ at: 1 }, { expireAfterSeconds: 180 * 24 * 60 * 60 });
securityAlertSchema.index({ ackAt: 1, lastAt: -1 });
securityAlertSchema.index({ key: 1, lastAt: -1 });

module.exports = mongoose.model('SecurityAlert', securityAlertSchema);
module.exports.SEVERITIES = SEVERITIES;
