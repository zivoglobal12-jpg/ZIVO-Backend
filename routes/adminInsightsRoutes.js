const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const insights = require('../controllers/adminInsightsController');

// Read-only figures for admin pages. `protect` limits employees to the pages they were given.
router.use(protect);

router.get('/dashboard', insights.dashboard);
router.get('/operations', insights.operations);
router.get('/analytics', insights.analytics);
router.get('/audit-logs', insights.auditLogs);
router.get('/negotiations', insights.negotiations);
router.get('/counter-offers', insights.counterOffers);
router.get('/storefront', insights.storefront);

module.exports = router;
