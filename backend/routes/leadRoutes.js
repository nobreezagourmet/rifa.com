const express = require('express');
const router = express.Router();
const { protect, admin } = require('../middleware/authMiddleware');
const { getLeads, getLeadStats, getLeadById } = require('../controllers/leadController');

// Dados pessoais de clientes: somente administradores
router.get('/', protect, admin, getLeads);
router.get('/stats', protect, admin, getLeadStats);
router.get('/:id', protect, admin, getLeadById);

module.exports = router;
