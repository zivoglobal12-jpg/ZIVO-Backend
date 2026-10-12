const express = require('express');
const router = express.Router();
const { uploadArtwork, getSellerArtworks, getArtworkById, toggleSavedArtwork, getSavedArtworks, acceptOffer, counterOffer, getCloudinarySignature } = require('../controllers/artworkController');
const { protectSeller } = require('../middleware/authMiddleware');

// Mount routes
router.get('/cloudinary-signature', protectSeller, getCloudinarySignature);
router.get('/', protectSeller, getSellerArtworks);
router.post('/upload', protectSeller, uploadArtwork);
router.get('/saved', protectSeller, getSavedArtworks);
router.post('/:id/save', protectSeller, toggleSavedArtwork);
router.get('/:id', protectSeller, getArtworkById);
router.put('/:id/accept-offer', protectSeller, acceptOffer);
router.put('/:id/counter-offer', protectSeller, counterOffer);

module.exports = router;
