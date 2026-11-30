const express = require('express');
const router = express.Router();
const { protect, admin } = require('../middleware/authMiddleware');
const { getAllCustomers, getCustomerStats } = require('../controllers/customerController');

// Dados pessoais de clientes: somente administradores
router.get('/', protect, admin, getAllCustomers);
router.get('/stats', protect, admin, getCustomerStats);

module.exports = router;
