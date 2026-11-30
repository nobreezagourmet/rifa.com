const express = require('express');
const router = express.Router();
const { protect, admin } = require('../middleware/authMiddleware');
const { upload } = require('../middleware/uploadMiddleware');
const {
    getStats,
    swapQuota,
    getSwaps,
    previewDraw,
    confirmDraw,
    createRaffle,
    deleteRaffle,
    getRaffles,
    getRaffle,
    getRaffleBuyers,
    getCustomerNumbers,
    getRefunds,
} = require('../controllers/adminController');
const { uploadSiteImage, removeSiteImage } = require('../controllers/settingsController');

// Todas as rotas deste arquivo exigem login de administrador
router.use(protect, admin);

router.get('/stats', getStats);
router.get('/refunds', getRefunds);

router.post('/create-raffle', upload.single('image'), createRaffle);
router.get('/raffles', getRaffles);
router.get('/raffle/:id', getRaffle);
router.get('/raffle/:id/buyers', getRaffleBuyers);
router.get('/raffle/:id/draw', previewDraw);
router.post('/raffle/:id/draw', confirmDraw);
router.get('/customer/:id/numbers', getCustomerNumbers);
router.delete('/raffle/:id', deleteRaffle);

// Identidade visual do site (logo)
router.post('/settings/:kind', upload.single('image'), uploadSiteImage);
router.delete('/settings/:kind', removeSiteImage);

router.post('/swap-quota', swapQuota);
router.get('/swaps', getSwaps);

module.exports = router;
