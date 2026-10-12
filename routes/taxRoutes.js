const express = require('express');
const router = express.Router();
const { 
  createTaxDocument, 
  getSellerTaxDocuments, 
  getAllTaxDocumentsAdmin, 
  deleteTaxDocument,
  downloadTaxDocument 
} = require('../controllers/taxDocumentController');
const { protect, protectSeller } = require('../middleware/authMiddleware');

// Public/Seller PDF stream/download endpoint
router.get('/download/:id', downloadTaxDocument);

// Seller route to get their tax documents
router.get('/seller', protectSeller, getSellerTaxDocuments);

// Admin routes
router.get('/admin', protect, getAllTaxDocumentsAdmin);
router.post('/admin', protect, createTaxDocument);
router.delete('/admin/:id', protect, deleteTaxDocument);

module.exports = router;
