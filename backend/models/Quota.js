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
}, {
    timestamps: true,
});

quotaSchema.index({ raffleId: 1, number: 1 }, { unique: true });
// Contagem de vendidas/reservadas por rifa e "meus números" por usuário
quotaSchema.index({ raffleId: 1, status: 1 });
quotaSchema.index({ ownerId: 1, status: 1 });

const Quota = mongoose.model('Quota', quotaSchema);

module.exports = Quota;