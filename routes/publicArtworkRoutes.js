const express = require('express');
const router = express.Router();
const { getAllArtworks } = require('../controllers/artworkController');
const { protectReviewer } = require('../middleware/authMiddleware');

// Get all artworks for reviewer dashboard
router.get('/', protectReviewer, getAllArtworks);

module.exports = router;
