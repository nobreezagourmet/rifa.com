const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const { limits } = require('../middleware/security');
const { createTicket, customerReply, myTickets } = require('../controllers/supportController');

// "Fale conosco" do site: só com login. O cliente acompanha as respostas em
// "Minhas mensagens" (sem protocolo + código de acesso). Limite por IP contra spam.
router.post('/', limits.supportCreate, protect, createTicket);
router.post('/reply', limits.supportLookup, protect, customerReply);
router.get('/mine', protect, myTickets);

module.exports = router;
