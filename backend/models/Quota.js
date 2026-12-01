const mongoose = require('mongoose');

const quotaSchema = mongoose.Schema({
    raffleId: {
        type: mongoose.Schema.Types.ObjectId,
        required: true,
        ref: 'Raffle',
    },
    number: {
        type: String,
        required: true,
    },
    status: {
        type: String,
        required: true,
        enum: ['available', 'reserved', 'sold'],
        default: 'available',
    },
    ownerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
    },
    reservationTimestamp: {
        type: Date,
    },
    // Pedido que pagou (ou reservou) esta cota. É o vínculo usado no estorno:
    // quando um pagamento é devolvido, só as cotas DAQUELE pedido voltam ao estoque.
    // Na troca entre clientes o vínculo acompanha o novo dono (cada pedido continua
    // "dono" da mesma quantidade de cotas). Cotas antigas podem não ter o campo.
    orderId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Order',
        default: undefined,
    },
}, {
    timestamps: true,
});

quotaSchema.index({ raffleId: 1, number: 1 }, { unique: true });
quotaSchema.index({ orderId: 1 }, { sparse: true });
// Contagem de vendidas/reservadas por rifa e "meus números" por usuário
quotaSchema.index({ raffleId: 1, status: 1 });
quotaSchema.index({ ownerId: 1, status: 1 });

const Quota = mongoose.model('Quota', quotaSchema);

module.exports = Quota;