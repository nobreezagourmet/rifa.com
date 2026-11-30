const mongoose = require('mongoose');

// Contadores de tentativas (login, cadastro, pedidos, 2FA, bloqueio de conta).
// Ficam no banco para não zerarem quando o servidor reinicia (deploy, plano
// grátis do Render dormindo...). O _id é um hash: nem e-mail nem IP ficam
// gravados em texto. O MongoDB apaga sozinho cada contador quando a janela vence.
const rateLimitSchema = mongoose.Schema({
    _id: { type: String },
    count: { type: Number, default: 0 },
    resetAt: { type: Date, required: true },
}, {
    versionKey: false,
});

rateLimitSchema.index({ resetAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('RateLimit', rateLimitSchema);
