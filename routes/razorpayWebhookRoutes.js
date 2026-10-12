const express = require('express');
const router = express.Router();
const { handleWebhook } = require('../controllers/buyerPaymentController');

// Mounted with express.raw() in server.js: the signature covers the exact bytes
// Razorpay sent, so the body must reach the handler unparsed.
router.post('/', handleWebhook);

module.exports = router;
