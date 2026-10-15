const express = require('express');
const router = express.Router();
const { protectBuyer, optionalBuyer } = require('../middleware/authMiddleware');

const catalog = require('../controllers/buyerCatalogController');
const wishlist = require('../controllers/buyerWishlistController');
const cart = require('../controllers/buyerCartController');
const profile = require('../controllers/buyerProfileController');
const orders = require('../controllers/buyerOrderController');
const payments = require('../controllers/buyerPaymentController');
const offers = require('../controllers/artworkOfferController');
const notifications = require('../controllers/buyerNotificationController');
const store = require('../controllers/storeAdminController');

// --- Catalog (public, personalised when signed in) ---
router.get('/artworks', optionalBuyer, catalog.listArtworks);
router.get('/artworks/:id', optionalBuyer, catalog.getArtwork);
router.get('/artists', catalog.listArtists);
router.get('/facets', catalog.listFacets);

// --- Account ---
router.get('/profile', protectBuyer, profile.getProfile);
router.put('/profile', protectBuyer, profile.updateProfile);
router.put('/password', protectBuyer, profile.changePassword);

// --- Addresses ---
router.get('/addresses', protectBuyer, profile.listAddresses);
router.post('/addresses', protectBuyer, profile.createAddress);
router.put('/addresses/:addressId/default', protectBuyer, profile.setDefaultAddress);
router.put('/addresses/:addressId', protectBuyer, profile.updateAddress);
router.delete('/addresses/:addressId', protectBuyer, profile.deleteAddress);

// --- Wishlist ---
router.get('/wishlist', protectBuyer, wishlist.getWishlist);
router.post('/wishlist', protectBuyer, wishlist.addToWishlist);
router.delete('/wishlist/:artworkId', protectBuyer, wishlist.removeFromWishlist);

// --- Cart ---
router.get('/cart', protectBuyer, cart.getCart);
router.post('/cart', protectBuyer, cart.addToCart);
router.delete('/cart', protectBuyer, cart.clearCart);
router.delete('/cart/:artworkId', protectBuyer, cart.removeFromCart);
router.get('/coupons', cart.listCoupons);
router.get('/storefront', store.getStorefront);

// --- Orders and checkout ---
router.post('/checkout', protectBuyer, orders.checkout);
router.get('/orders', protectBuyer, orders.listOrders);
router.get('/orders/:id', protectBuyer, orders.getOrder);
router.get('/orders/:id/invoice', protectBuyer, orders.getInvoice);
router.post('/orders/:id/pay', protectBuyer, orders.retryPayment);
router.post('/orders/:id/cancel', protectBuyer, orders.cancelOrder);
router.post('/orders/:id/return', protectBuyer, orders.requestReturn);

// --- Payments ---
router.post('/payments/verify', protectBuyer, payments.verifyPayment);
router.post('/payments/failed', protectBuyer, payments.reportFailure);
router.get('/payments/order/:orderId', protectBuyer, payments.getPaymentForOrder);

// --- Buyer negotiation on an artwork ---
router.get('/offers', protectBuyer, offers.listMyOffers);
router.post('/offers', protectBuyer, offers.createOffer);
router.get('/offers/:id', protectBuyer, offers.getMyOffer);
router.post('/offers/:id/withdraw', protectBuyer, offers.withdrawOffer);
router.post('/offers/:id/accept', protectBuyer, offers.acceptCounter);

// --- Notifications ---
router.get('/notifications', protectBuyer, notifications.listNotifications);
router.get('/notifications/unread-count', protectBuyer, notifications.unreadCount);
router.post('/notifications/read-all', protectBuyer, notifications.markAllRead);
router.post('/notifications/:id/read', protectBuyer, notifications.markRead);

module.exports = router;
