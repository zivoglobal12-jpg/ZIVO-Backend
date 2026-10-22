const express = require('express');
const router = express.Router();
const { authAdmin, getAdminProfile, logoutAdmin, updateAdminPassword, updateAdminProfile, getMyActivity } = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');

router.post('/login', authAdmin);
router.post('/logout', logoutAdmin);
router.get('/profile', protect, getAdminProfile);
router.put('/profile', protect, updateAdminProfile);
router.get('/activity', protect, getMyActivity);
router.post('/change-password', protect, updateAdminPassword);

module.exports = router;
