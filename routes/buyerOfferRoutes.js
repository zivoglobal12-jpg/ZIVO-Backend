const express = require('express');
const router = express.Router();
const {
  getActiveOffer,
  createOffer,
  getOffers,
  updateOffer,
  deleteOffer,
} = require('../controllers/buyerOfferController');
const { protect } = require('../middleware/authMiddleware');

// Public route
router.get('/active', getActiveOffer);

// Admin routes. These decide what every storefront visitor sees, so they are
// authenticated now; previously an unauthenticated POST could publish a banner
// to the live site.
router.get('/', protect, getOffers);
router.post('/', protect, createOffer);
router.put('/:id', protect, updateOffer);
router.delete('/:id', protect, deleteOffer);

module.exports = router;
