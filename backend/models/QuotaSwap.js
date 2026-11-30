const mongoose = require('mongoose');

// Histórico de trocas de números (permuta 1 por 1) feitas pelo admin.
// Cada registro guarda quem fez, quando e quais números mudaram de dono.
const quotaSwapSchema = mongoose.Schema({
    raffleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Raffle', required: true, index: true },
    adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    userA: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    numberA: { type: String, required: true }, // saiu de A e foi para B
    userB: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    numberB: { type: String, required: true }, // saiu de B e foi para A
}, {
    timestamps: true,
});

module.exports = mongoose.model('QuotaSwap', quotaSwapSchema);
