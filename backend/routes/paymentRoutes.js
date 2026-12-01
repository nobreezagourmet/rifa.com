const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const { limits } = require('../middleware/security');
const { createOrder, handleWebhook, getMyOrder, getMyPendingOrders } = require('../controllers/paymentController');

router.post('/create-order', limits.createOrder, protect, createOrder);
router.post('/webhook', handleWebhook);
// Pedidos do próprio cliente (situação do pagamento e PIX pendente)
router.get('/orders', protect, getMyPendingOrders);
router.get('/orders/:id', protect, getMyOrder);

module.exports = router;
