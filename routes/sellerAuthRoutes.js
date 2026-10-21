const express = require('express');
const router = express.Router();
const { registerSeller, loginSeller, logoutSeller, updateSellerProfile, getSellerProfile, sendOtp, verifyOtp, getCaptcha } = require('../controllers/sellerAuthController');
const { protectSeller } = require('../middleware/authMiddleware');
const sellerAuth = require('../controllers/sellerAuthController');
const insights = require('../controllers/sellerInsightsController');
const wallet = require('../controllers/sellerWalletController');

router.get('/captcha', getCaptcha);
router.post('/send-otp', sendOtp);
router.post('/verify-otp', verifyOtp);
router.post('/register', registerSeller);
router.post('/login', loginSeller);
router.post('/logout', logoutSeller);
// Forgot password: mobile OTP → confirm account → new password
router.post('/forgot-password/send-otp', sellerAuth.forgotPasswordSendOtp);
router.post('/forgot-password/verify-otp', sellerAuth.forgotPasswordVerifyOtp);
router.post('/forgot-password/reset', sellerAuth.forgotPasswordReset);
router.put('/profile', protectSeller, updateSellerProfile);
router.get('/profile', protectSeller, getSellerProfile);

// Dashboard, wallet, analytics and exhibitions — all computed from live records.
router.get('/dashboard', protectSeller, insights.getDashboard);
// Wallet: balances live in SellerWallet and move only through utils/walletService.
router.get('/wallet', protectSeller, wallet.getWallet);
router.get('/wallet/transactions', protectSeller, wallet.listTransactions);
router.get('/wallet/withdrawal-rules', protectSeller, wallet.getWithdrawalRules);
router.get('/wallet/withdrawals', protectSeller, wallet.listWithdrawals);
router.post('/wallet/withdrawals', protectSeller, wallet.createWithdrawal);
router.get('/wallet/withdrawals/:id', protectSeller, wallet.getWithdrawal);
router.post('/wallet/withdrawals/:id/cancel', protectSeller, wallet.cancelWithdrawal);
router.get('/wallet/unlock-appeals', protectSeller, wallet.listUnlockAppeals);
router.post('/wallet/unlock-appeals', protectSeller, wallet.createUnlockAppeal);
router.get('/notifications', protectSeller, wallet.listNotifications);
router.post('/notifications/read', protectSeller, wallet.markNotificationsRead);
router.get('/analytics', protectSeller, insights.getAnalytics);
router.get('/kyc', protectSeller, insights.getKyc);
// Aadhaar verification by UIDAI OTP (Cashfree Secure ID)
const sellerKyc = require('../controllers/sellerKycController');
router.post('/kyc/aadhaar/send-otp', protectSeller, sellerKyc.sendAadhaarOtp);
router.post('/kyc/aadhaar/verify-otp', protectSeller, sellerKyc.verifyAadhaarOtp);
router.get('/exhibitions', protectSeller, insights.listExhibitions);
router.post('/exhibitions/:id/entries', protectSeller, insights.submitEntry);
router.delete('/exhibitions/:id/entries/:artworkId', protectSeller, insights.withdrawEntry);

module.exports = router;
