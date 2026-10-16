const mongoose = require('mongoose');

/**
 * A seller's withdrawal request. The seller asks; an admin marks it processing
 * and then paid (with the bank reference) or rejected. Requested, processing
 * and paid payouts all count against the seller's available balance, so the
 * same money can never be asked for twice.
 */
const PAYOUT_STATUSES = ['requested', 'processing', 'paid', 'rejected'];

const payoutSchema = new mongoose.Schema(
  {
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seller', required: true, index: true },
    reference: { type: String, required: true, unique: true },
    amount: { type: Number, required: true, min: 1 },
    status: { type: String, enum: PAYOUT_STATUSES, default: 'requested', index: true },
    /** Bank details as they were when the request was made. */
    bank: {
      bankName: { type: String, default: '' },
      accountName: { type: String, default: '' },
      accountNo: { type: String, default: '' },
      ifsc: { type: String, default: '' },
    },
    sellerNote: { type: String, default: '' },
    adminNote: { type: String, default: '' },
    /** Bank / UTR reference recorded when the transfer is made. */
    transferReference: { type: String, default: '' },
    handledBy: { type: String, default: '' },
    paidAt: { type: Date, default: null },
  },
  { timestamps: true }
);

payoutSchema.statics.STATUSES = PAYOUT_STATUSES;
payoutSchema.statics.COMMITTED_STATUSES = ['requested', 'processing', 'paid'];

module.exports = mongoose.model('Payout', payoutSchema);
