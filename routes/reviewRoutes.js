const express = require('express');
const router = express.Router();
const reviewController = require('../controllers/reviewController');

// In a real scenario, you'd add middleware here to protect this route (e.g., verify token)
// router.post('/price-evaluation', verifyReviewerToken, reviewController.evaluatePrice);

router.post('/price-evaluation', reviewController.evaluatePrice);
router.post('/price-evaluation-save', reviewController.savePriceEvaluation);
router.post('/process', reviewController.processReview);
router.post('/submit-offer', reviewController.submitOffer);
router.post('/accept-counter', reviewController.acceptCounterOffer);

module.exports = router;
