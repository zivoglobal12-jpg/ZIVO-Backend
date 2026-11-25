const express = require('express');
const router = express.Router();
const { registerBuyer, sendSignupCode, loginBuyer, getBuyerProfile, forgotPassword, resetPassword } = require('../controllers/buyerAuthController');
const { protectBuyer } = require('../middleware/authMiddleware');

router.post('/register/send-code', sendSignupCode);
router.post('/register', registerBuyer);
router.post('/login', loginBuyer);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);
router.get('/profile', protectBuyer, getBuyerProfile);

module.exports = router;
