const mongoose = require('mongoose');

// Atendimento (Fale conosco): dúvida enviada pelo site e respondida pelo painel.
// O cliente acompanha pelo protocolo + código de acesso (o código fica só como
// hash no banco) ou, se estiver logado, em "Minhas mensagens".
const SUBJECTS = ['pagamento', 'numeros', 'sorteio', 'premio', 'conta', 'sugestao', 'outro'];

const messageSchema = new mongoose.Schema({
    from: { type: String, enum: ['cliente', 'equipe'], required: true },
    text: { type: String, required: true, maxlength: 2000 },
    adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    at: { type: Date, default: Date.now },
}, { _id: false });

const supportTicketSchema = new mongoose.Schema({
    protocol: { type: String, required: true, unique: true },
    // Código de acesso dos atendimentos antigos (de visitantes). Hoje o atendimento
    // é sempre de uma conta e o cliente acompanha em "Minhas mensagens".
    accessCodeHash: { type: String, default: null, select: false },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    socialName: { type: String, default: '', trim: true, maxlength: 100 },
    phone: { type: String, default: '' },
    email: { type: String, default: '', lowercase: true, trim: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    raffleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Raffle', default: null },
    subject: { type: String, enum: SUBJECTS, required: true },
    // aberto = aguardando a equipe · respondido = aguardando o cliente · fechado
    status: { type: String, enum: ['aberto', 'respondido', 'fechado'], default: 'aberto', index: true },
    messages: { type: [messageSchema], default: [] },
    lastMessageAt: { type: Date, default: Date.now },
}, {
    timestamps: true,
});

supportTicketSchema.index({ status: 1, lastMessageAt: -1 });

module.exports = mongoose.model('SupportTicket', supportTicketSchema);
module.exports.SUBJECTS = SUBJECTS;
