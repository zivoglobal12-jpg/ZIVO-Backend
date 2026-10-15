const express = require('express');
const router = express.Router();
const { protect, requireSuperadmin } = require('../middleware/authMiddleware');
const subAdmins = require('../controllers/subAdminController');

router.use(protect, requireSuperadmin);

router.get('/', subAdmins.listSubAdmins);
router.post('/', subAdmins.createSubAdmin);
router.put('/:id', subAdmins.updateSubAdmin);
router.delete('/:id', subAdmins.deleteSubAdmin);

module.exports = router;
