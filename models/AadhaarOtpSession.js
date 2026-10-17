const mongoose = require('mongoose');

/**
 * A seller's Aadhaar OTP in progress: which Aadhaar the OTP was requested for
 * and the provider's reference. One per seller; MongoDB deletes it when it
 * expires, and a successful verification deletes it straight away.
 */
const aadhaarOtpSessionSchema = new mongoose.Schema({
  sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seller', required: true, unique: true },
  aadhaarNumber: { type: String, required: true },
  refId: { type: String, required: true },
  /** Test mode only: HMAC of the code we generated (Cashfree keeps its own). */
  codeHash: { type: String, default: '' },
  attempts: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true },
});

aadhaarOtpSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('AadhaarOtpSession', aadhaarOtpSessionSchema);
