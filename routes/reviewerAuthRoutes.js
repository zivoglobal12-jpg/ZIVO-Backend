const express = require('express');
const router = express.Router();
const { authReviewer, registerReviewer, getReviewerProfile, getAllReviewers, updateReviewerProfile, getAssignedArtworks, sendOtp, verifyOtp, changePassword, logoutReviewer } = require('../controllers/reviewerAuthController');
const { protectReviewer, protect } = require('../middleware/authMiddleware');
const reviewerAuth = require('../controllers/reviewerAuthController');

router.post('/send-otp', sendOtp);
router.post('/register-send-otp', sendOtp);
router.post('/verify-otp', verifyOtp);
router.post('/register-verify-otp', verifyOtp);
router.post('/login', authReviewer);
router.post('/register', registerReviewer);
router.post('/register-complete', registerReviewer);
router.post('/logout', logoutReviewer);
// Forgot password: mobile OTP → confirm account → new password
router.post('/forgot-password/send-otp', reviewerAuth.forgotPasswordSendOtp);
router.post('/forgot-password/verify-otp', reviewerAuth.forgotPasswordVerifyOtp);
router.post('/forgot-password/reset', reviewerAuth.forgotPasswordReset);
router.post('/change-password', protectReviewer, changePassword);
router.get('/profile', protectReviewer, getReviewerProfile);
router.put('/profile', protectReviewer, updateReviewerProfile);
router.get('/all', protect, getAllReviewers);
router.get('/artworks', protectReviewer, getAssignedArtworks);

module.exports = router;
