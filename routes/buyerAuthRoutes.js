const express = require('express');
const router = express.Router();
const { registerBuyer, loginBuyer, getBuyerProfile } = require('../controllers/buyerAuthController');
const { protectBuyer } = require('../middleware/authMiddleware');

router.post('/register', registerBuyer);
router.post('/login', loginBuyer);
router.get('/profile', protectBuyer, getBuyerProfile);

module.exports = router;
