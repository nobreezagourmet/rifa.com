const express = require('express');
const router = express.Router();
const { protect, admin } = require('../middleware/authMiddleware');
const { getAllCustomers } = require('../controllers/customerController');

// Dados pessoais de clientes: somente administradores
router.get('/', protect, admin, getAllCustomers);

module.exports = router;
