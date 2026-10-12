const express = require('express');
const router = express.Router();
const {
  getMetadata,
  getAllMetadataAdmin,
  createMetadata,
  updateMetadata,
  deleteMetadata
} = require('../controllers/metadataController');
const { protect } = require('../middleware/authMiddleware');

// Public/Seller route to get active metadata for dropdowns
// Note: We leave this unprotected or just loosely protected so the app can fetch it.
// Assuming sellers don't need a token just to see categories, but if they do, we can add protectSeller.
// Let's make it public for simplicity so the app can load them anytime.
router.get('/', getMetadata);

// Admin routes for CRUD operations
router.get('/all', protect, getAllMetadataAdmin);
router.post('/', protect, createMetadata);
router.put('/:id', protect, updateMetadata);
router.delete('/:id', protect, deleteMetadata);

module.exports = router;
