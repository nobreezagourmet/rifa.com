const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const { limits } = require('../middleware/security');
const { createOrder, handleWebhook } = require('../controllers/paymentController');

router.post('/create-order', limits.createOrder, protect, createOrder);
router.post('/webhook', handleWebhook);

module.exports = router;
