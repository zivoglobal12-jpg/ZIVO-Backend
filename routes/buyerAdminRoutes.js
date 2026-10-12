const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const buyerAdmin = require('../controllers/buyerAdminController');
const offers = require('../controllers/artworkOfferController');

// Everything below is admin-only. `protect` resolves req.admin, which the offer
// and order handlers stamp onto the records they change.
router.use(protect);

// Buyers
router.get('/buyers', buyerAdmin.listBuyers);
router.get('/buyers/:id', buyerAdmin.getBuyer);
router.put('/buyers/:id/block', buyerAdmin.setBuyerBlocked);

// Orders
router.get('/orders', buyerAdmin.listOrders);
router.get('/orders/:id', buyerAdmin.getOrder);
router.get('/orders/:id/invoice', buyerAdmin.getOrderInvoice);
router.post('/orders/:id/status', buyerAdmin.updateOrderStatus);
router.post('/orders/:id/refund', buyerAdmin.refundOrder);

// Payments ledger
router.get('/payments', buyerAdmin.listPayments);

// Reserved / sold inventory
router.get('/artworks', buyerAdmin.listSoldArtworks);

// Artwork offer queue (buyer negotiation, not the promotional BuyerOffer banners)
router.get('/offers', offers.listAllOffers);
router.post('/offers/:id/accept', offers.adminAccept);
router.post('/offers/:id/counter', offers.adminCounter);
router.post('/offers/:id/reject', offers.adminReject);

module.exports = router;
