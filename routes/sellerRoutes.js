const express = require('express');
const router = express.Router();
const {
  createSeller,
  getSellers,
  getSellerById,
  updateSeller,
  deleteSeller,
  updateKYCStatus,
  sendAadhaarOTP,
  verifyAadhaarOTP
} = require('../controllers/sellerController');
const { protect } = require('../middleware/authMiddleware');

router.route('/')
  .get(protect, getSellers);

router.route('/:id')
  .get(protect, getSellerById)
  .put(protect, updateSeller)
  .delete(protect, deleteSeller);

router.route('/:id/kyc')
  .patch(protect, updateKYCStatus);

router.route('/:id/kyc/aadhaar/send-otp')
  .post(protect, sendAadhaarOTP);

router.route('/:id/kyc/aadhaar/verify-otp')
  .post(protect, verifyAadhaarOTP);

module.exports = router;
