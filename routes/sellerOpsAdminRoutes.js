const express = require('express');
const router = express.Router();
const { protect, requireSuperadmin } = require('../middleware/authMiddleware');
const ops = require('../controllers/sellerOpsAdminController');

router.use(protect, requireSuperadmin);

router.get('/exhibitions', ops.listExhibitions);
router.post('/exhibitions', ops.createExhibition);
router.put('/exhibitions/:id', ops.updateExhibition);
router.delete('/exhibitions/:id', ops.deleteExhibition);
router.get('/exhibitions/:id/entries', ops.listEntries);
router.put('/exhibitions/:id/entries/:entryId', ops.decideEntry);

router.get('/payouts', ops.listPayouts);
router.put('/payouts/:id', ops.updatePayout);

module.exports = router;
