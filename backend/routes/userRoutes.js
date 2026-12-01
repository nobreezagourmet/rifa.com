const express = require('express');
const router = express.Router();
const {
    authUser, registerUser, logoutUser, getMyProfile, updateMyProfile, changeMyPassword,
    getRecoveryOptions, requestRecovery, resetPasswordWithCode,
} = require('../controllers/userController');
const { getMyNumbers, swapReservedNumber } = require('../controllers/userQuotaController');
const { protect } = require('../middleware/authMiddleware');
const { limits } = require('../middleware/security');

router.post('/register', limits.register, registerUser);
router.post('/login', limits.loginPerIp, limits.loginPerAccount, authUser);
router.post('/logout', protect, logoutUser);
// Recuperação de conta ("Esqueci minha senha")
router.get('/recovery/options', getRecoveryOptions);
router.post('/recovery/request', limits.recoveryPerIp, limits.recoveryPerAccount, requestRecovery);
// (as tentativas do código já são limitadas a 5 por código, no próprio controller)
router.post('/recovery/reset', limits.recoveryReset, resetPasswordWithCode);
router.get('/my-numbers', protect, getMyNumbers);
// Área do cliente ("Minha conta")
router.get('/me', protect, getMyProfile);
router.put('/me', limits.account, protect, updateMyProfile);
router.put('/me/password', limits.account, protect, changeMyPassword);
// Troca de número reservado (PIX ainda não pago) por outro disponível
router.post('/my-numbers/swap', limits.swap, protect, swapReservedNumber);

module.exports = router;
