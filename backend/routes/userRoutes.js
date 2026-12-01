const express = require('express');
const router = express.Router();
const { authUser, registerUser, logoutUser } = require('../controllers/userController');
const { getMyNumbers, swapReservedNumber } = require('../controllers/userQuotaController');
const { protect } = require('../middleware/authMiddleware');
const { limits } = require('../middleware/security');

router.post('/register', limits.register, registerUser);
router.post('/login', limits.loginPerIp, limits.loginPerAccount, authUser);
router.post('/logout', protect, logoutUser);
router.get('/my-numbers', protect, getMyNumbers);
// Troca de número reservado (PIX ainda não pago) por outro disponível
router.post('/my-numbers/swap', limits.swap, protect, swapReservedNumber);

module.exports = router;
