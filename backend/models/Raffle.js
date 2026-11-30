const mongoose = require('mongoose');

const { randomUUID } = require('crypto');

const generateUUID = () => randomUUID();

const raffleSchema = mongoose.Schema({
    // ID Único de Criação (UUID) - Campo crucial
    creationId: {
        type: String,
        required: true,
        unique: true,
        default: () => `RFL-${generateUUID()}`,
        index: true
    },
    // ID Numérico Sequencial para fácil referência
    sequentialId: {
        type: Number,
        required: true,
        unique: true,
        index: true
    },
    title: {
        type: String,
        required: true,
        trim: true,
    },
    description: {
        type: String,
        trim: true,
        default: 'Rifa emocionante com ótimos prêmios!'
    },
    pricePerQuota: {
        type: Number,
        required: true,
        min: 0.01,
        default: 0,
    },
    totalQuotas: {
        type: Number,
        required: true,
        min: 1,
        max: 100000,
        default: 0,
    },
    availableQuotas: {
        type: Number,
        required: true,
        min: 0,
        default: function() {
            return this.totalQuotas;
        }
    },
    isActive: {
        type: Boolean,
        required: true,
        default: false,
    },
    status: {
        type: String,
        // 'inactive' é usado ao desativar uma rifa pelo painel; sem ele o
        // toggle falhava na validação e a rifa nunca era desativada.
        enum: ['active', 'inactive', 'completed', 'cancelled', 'draft'],
        default: 'draft'
    },
    imageUrl: {
        type: String,
        default: null,
    },
    imageFileName: {
        type: String,
        default: null,
    },
    quickSelectPackages: [{
        type: Number,
        min: 1,
        max: 100000,
    }],
    // Resultado do sorteio (preenchido quando o admin define o vencedor)
    winningNumber: {
        type: String,
        default: null,
    },
    winnerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null,
    },
    drawnAt: {
        type: Date,
        default: null,
    },
    // Campo para estatísticas
    totalParticipants: {
        type: Number,
        default: 0,
        min: 0
    },
    totalRevenue: {
        type: Number,
        default: 0,
        min: 0
    }
}, {
    timestamps: true,
});

// Gera o sequentialId antes da validação
raffleSchema.pre('validate', async function () {
    if (this.isNew && (!this.sequentialId || isNaN(this.sequentialId))) {
        const lastRaffle = await this.constructor.findOne({}, { sequentialId: 1 }, { sort: { sequentialId: -1 } });
        this.sequentialId = lastRaffle ? (lastRaffle.sequentialId || 0) + 1 : 1;
    }
});

// Garante o creationId
raffleSchema.pre('save', function () {
    if (this.isNew && !this.creationId) {
        this.creationId = `RFL-${generateUUID()}`;
    }
});

// Método para obter ID formatado
raffleSchema.methods.getFormattedId = function() {
    return `RFL-${this.sequentialId.toString().padStart(6, '0')}`;
};

// Método para obter ID completo
raffleSchema.methods.getCompleteId = function() {
    return `${this.creationId} (${this.getFormattedId()})`;
};

const Raffle = mongoose.model('Raffle', raffleSchema);

module.exports = Raffle;