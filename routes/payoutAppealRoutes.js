const express = require('express');
const router = express.Router();
const { protect, requireSuperadmin } = require('../middleware/authMiddleware');
const appeals = require('../controllers/payoutAppealController');

// Admin → Products → Payout Appeals: unlock appeals and paying withdrawals.
router.use(protect, requireSuperadmin);

router.get('/summary', appeals.getSummary);
router.get('/', appeals.listAppeals);
router.post('/withdrawals/:id/pay', appeals.payWithdrawal);
router.post('/withdrawals/:id/sync', appeals.syncWithdrawal);
router.post('/:id/approve', appeals.approve);
router.post('/:id/reject', appeals.reject);
router.post('/:id/request-info', appeals.requestInfo);

module.exports = router;
