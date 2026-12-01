const mongoose = require('mongoose');

// Histórico de trocas de números. Dois tipos:
//  - 'admin'    : permuta 1 por 1 de números PAGOS entre dois clientes, feita pelo
//                 admin (atendimento). Guarda quem fez, quando e o motivo.
//  - 'reserved' : o próprio cliente trocou um número RESERVADO (PIX ainda não pago)
//                 por outro número disponível. userB/numberB = número novo.
const quotaSwapSchema = mongoose.Schema({
    kind: { type: String, enum: ['admin', 'reserved'], default: 'admin', index: true },
    raffleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Raffle', required: true, index: true },
    adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
    userA: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    numberA: { type: String, required: true }, // admin: saiu de A e foi para B · reserved: número devolvido
    userB: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    numberB: { type: String, required: true }, // admin: saiu de B e foi para A · reserved: número novo
    reason: { type: String, default: '', maxlength: 300 },
}, {
    timestamps: true,
});

module.exports = mongoose.model('QuotaSwap', quotaSwapSchema);
