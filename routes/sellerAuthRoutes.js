const express = require('express');
const router = express.Router();
const { registerSeller, loginSeller, logoutSeller, updateSellerProfile, getSellerProfile, sendOtp, verifyOtp, getCaptcha } = require('../controllers/sellerAuthController');
const { protectSeller } = require('../middleware/authMiddleware');
const insights = require('../controllers/sellerInsightsController');

router.get('/captcha', getCaptcha);
router.post('/send-otp', sendOtp);
router.post('/verify-otp', verifyOtp);
router.post('/register', registerSeller);
router.post('/login', loginSeller);
router.post('/logout', logoutSeller);
router.put('/profile', protectSeller, updateSellerProfile);
router.get('/profile', protectSeller, getSellerProfile);

// Dashboard, wallet, analytics and exhibitions — all computed from live records.
router.get('/dashboard', protectSeller, insights.getDashboard);
router.get('/wallet', protectSeller, insights.getWallet);
router.post('/wallet/withdraw', protectSeller, insights.requestWithdrawal);
router.get('/analytics', protectSeller, insights.getAnalytics);
router.get('/kyc', protectSeller, insights.getKyc);
router.get('/exhibitions', protectSeller, insights.listExhibitions);
router.post('/exhibitions/:id/entries', protectSeller, insights.submitEntry);
router.delete('/exhibitions/:id/entries/:artworkId', protectSeller, insights.withdrawEntry);

module.exports = router;
