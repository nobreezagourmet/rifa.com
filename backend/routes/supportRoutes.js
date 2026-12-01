const express = require('express');
const router = express.Router();
const { protect, optionalAuth } = require('../middleware/authMiddleware');
const { limits } = require('../middleware/security');
const { createTicket, lookupTicket, customerReply, myTickets } = require('../controllers/supportController');

// "Fale conosco" do site. Logado ou visitante; limites por IP contra spam
// e contra tentativa de adivinhar código de acesso.
router.post('/', limits.supportCreate, optionalAuth, createTicket);
router.post('/lookup', limits.supportLookup, optionalAuth, lookupTicket);
router.post('/reply', limits.supportLookup, optionalAuth, customerReply);
router.get('/mine', protect, myTickets);

module.exports = router;
