const mongoose = require('mongoose');

// Pedido de compra de cotas. É a "fonte da verdade" do pagamento:
// o webhook do gateway identifica o pedido pelo transactionId (ou orderId)
// e só então entrega as cotas — nunca confia em números/usuário vindos do payload.
const orderSchema = mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    raffleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Raffle', required: true, index: true },
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true },
    amount: { type: Number, required: true },
    // Números reservados na criação do pedido
    numbers: [{ type: String }],
    status: {
        type: String,
        enum: ['pending', 'paid', 'expired', 'cancelled'],
        default: 'pending',
        index: true,
    },
    transactionId: { type: String, default: null },
    expiresAt: { type: Date, required: true },
    paidAt: { type: Date, default: null },
    // Pagamento chegou depois da reserva expirar: números entregues no lugar
    // dos originais e quantos ficaram faltando (precisa de reembolso manual).
    replacedNumbers: [{ type: String }],
    shortfall: { type: Number, default: 0 },
}, {
    timestamps: true,
});

orderSchema.index({ transactionId: 1 }, { unique: true, partialFilterExpression: { transactionId: { $type: 'string' } } });
orderSchema.index({ status: 1, expiresAt: 1 });
orderSchema.index({ userId: 1, raffleId: 1, status: 1 });
// Limite de pedidos não pagos por conta na última hora (services/orderLimits.js)
orderSchema.index({ userId: 1, createdAt: -1 });
// No máximo UM pedido pendente por cliente em cada rifa — garantido pelo banco,
// mesmo com dois pedidos disparados ao mesmo tempo.
orderSchema.index(
    { userId: 1, raffleId: 1 },
    { unique: true, partialFilterExpression: { status: 'pending' }, name: 'one_pending_order_per_raffle' }
);

module.exports = mongoose.model('Order', orderSchema);
