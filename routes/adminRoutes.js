const express = require('express');
const router = express.Router();
const { 
  getAllArtworks, updateArtworkStatus, assignReviewer, updateArtwork, deleteArtwork, 
  updateReviewerStatus, deleteReviewer,
  getAllSellers, getSellerById, updateSeller, deleteSeller, getAssignmentsHistory
} = require('../controllers/adminController');
const { protect } = require('../middleware/authMiddleware'); // Admin auth

// Artworks routes
router.get('/artworks', protect, getAllArtworks);
router.put('/artworks/:id/status', protect, updateArtworkStatus);
router.put('/artworks/:id/assign', protect, assignReviewer);
router.put('/artworks/:id', protect, updateArtwork);
router.delete('/artworks/:id', protect, deleteArtwork);
router.get('/assignments-history', protect, getAssignmentsHistory);

// Reviewers routes
router.put('/reviewers/:id/status', protect, updateReviewerStatus);
router.delete('/reviewers/:id', protect, deleteReviewer);

// Sellers routes
router.get('/sellers', protect, getAllSellers);
router.get('/sellers/:id', protect, getSellerById);
router.put('/sellers/:id', protect, updateSeller);
router.delete('/sellers/:id', protect, deleteSeller);

module.exports = router;
