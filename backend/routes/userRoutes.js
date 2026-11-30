const express = require('express');
const router = express.Router();
const { authUser, registerUser } = require('../controllers/userController');
const { getMyNumbers } = require('../controllers/userQuotaController');
const { protect } = require('../middleware/authMiddleware');
const { limits } = require('../middleware/security');

router.post('/register', limits.register, registerUser);
router.post('/login', limits.loginPerIp, limits.loginPerAccount, authUser);
router.get('/my-numbers', protect, getMyNumbers);

module.exports = router;
