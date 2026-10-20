const express = require('express');
const router = express.Router();
const { protect, requireOwner } = require('../middleware/authMiddleware');
const employees = require('../controllers/employeeController');

// Main admin only: employees can never create or change employees.
router.use(protect, requireOwner);

router.get('/pages', employees.listPages);
router.get('/', employees.listEmployees);
router.post('/email-otp', employees.sendEmailOtp);
router.post('/email-otp/verify', employees.verifyEmailOtp);
router.post('/', employees.createEmployee);
router.put('/:id', employees.updateEmployee);
router.delete('/:id', employees.deleteEmployee);

module.exports = router;
