const express = require('express');
const router = express.Router();
const { protect, requireSuperadmin } = require('../middleware/authMiddleware');
const products = require('../controllers/productAdminController');

// Admin → Products: buy reviewed artworks, price them, publish to the buyer storefront.
router.use(protect, requireSuperadmin);

router.get('/summary', products.getSummary);
router.get('/', products.listProducts);
router.get('/:id', products.getProduct);
router.put('/:id/pricing', products.setPricing);
router.post('/:id/purchase', products.purchase);
router.post('/:id/publish', products.publish);
router.post('/:id/unpublish', products.unpublish);
router.post('/:id/detailing/upload-signature', products.detailingUploadSignature);
router.put('/:id/detailing', products.saveDetailing);

module.exports = router;
