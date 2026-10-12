const express = require('express');
const router = express.Router();
const { authAdmin, getAdminProfile, logoutAdmin, updateAdminPassword } = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');

router.post('/login', authAdmin);
router.post('/logout', logoutAdmin);
router.get('/profile', protect, getAdminProfile);
router.post('/change-password', protect, updateAdminPassword);

module.exports = router;
