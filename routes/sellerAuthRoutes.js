const express = require('express');
const router = express.Router();
const { registerSeller, loginSeller, logoutSeller, updateSellerProfile, getSellerProfile, sendOtp, verifyOtp, getCaptcha } = require('../controllers/sellerAuthController');
const { protectSeller } = require('../middleware/authMiddleware');

router.get('/captcha', getCaptcha);
router.post('/send-otp', sendOtp);
router.post('/verify-otp', verifyOtp);
router.post('/register', registerSeller);
router.post('/login', loginSeller);
router.post('/logout', logoutSeller);
router.put('/profile', protectSeller, updateSellerProfile);
router.get('/profile', protectSeller, getSellerProfile);

module.exports = router;
