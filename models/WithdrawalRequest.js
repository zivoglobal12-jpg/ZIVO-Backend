const mongoose = require('mongoose');

/**
 * A seller asking for their available balance to be paid to a bank account.
 * The amount is reserved in the wallet the moment the request is created.
 *
 *   pending → under_review → approved → processing → paid
 *   pending / under_review / approved → rejected   (reservation released)
 *   approved / processing → failed                  (released only when the
 *                                                     admin confirms no money left)
 *   pending → cancelled                             (by the seller; released)
 *
 * `paid` is set only by an admin with a bank/UTR reference: this system never
 * moves money itself.
 */
const STATUSES = ['pending', 'under_review', 'approved', 'processing', 'paid', 'rejected', 'failed', 'cancelled'];

const FLOW = {
  pending: ['under_review', 'approved', 'rejected', 'cancelled'],
  under_review: ['approved', 'rejected'],
  approved: ['processing', 'paid', 'rejected', 'failed'],
  processing: ['paid', 'failed'],
  paid: [],
  rejected: [],
  failed: [],
  cancelled: [],
};

const withdrawalRequestSchema = new mongoose.Schema(
  {
    requestNumber: { type: String, required: true, unique: true },
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seller', required: true, index: true },
    amountPaise: { type: Number, required: true, min: 1 },
    feePaise: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: STATUSES, default: 'pending', index: true },
    /** Separate from status: what the bank transfer itself did. */
    settlementStatus: { type: String, enum: ['not_started', 'initiated', 'settled', 'failed'], default: 'not_started' },
    bank: {
      accountHolder: { type: String, required: true },
      accountNumberEncrypted: { type: String, required: true },
      accountLast4: { type: String, required: true },
      ifsc: { type: String, required: true },
      bankName: { type: String, default: '' },
    },
    /** The seller app's Idempotency-Key, so a double-tapped submit creates one request. */
    clientKey: { type: String, default: undefined },
    sellerRemarks: { type: String, default: '' },
    /** Set when the admin pays through RazorpayX ("Pay"). */
    payout: {
      provider: { type: String },
      payoutId: { type: String },
      status: { type: String },
      utr: { type: String },
      mode: { type: String },
      failureReason: { type: String },
      initiatedAt: { type: Date },
      initiatedBy: { type: String },
      lastSyncedAt: { type: Date },
    },
    adminRemarks: { type: String, default: '' },
    paymentReference: { type: String, default: '' },
    failureReason: { type: String, default: '' },
    expectedBy: { type: Date, default: null },
    history: [
      {
        from: String,
        to: String,
        actorType: { type: String, enum: ['admin', 'seller', 'system'] },
        actorId: String,
        note: String,
        at: { type: Date, default: Date.now },
        _id: false,
      },
    ],
    reviewedAt: { type: Date, default: null },
    approvedAt: { type: Date, default: null },
    approvedBy: { type: String, default: '' },
    paidAt: { type: Date, default: null },
    paidBy: { type: String, default: '' },
    closedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

withdrawalRequestSchema.index({ status: 1, createdAt: -1 });
withdrawalRequestSchema.index(
  { sellerId: 1, clientKey: 1 },
  { unique: true, partialFilterExpression: { clientKey: { $type: 'string' } } }
);
withdrawalRequestSchema.statics.STATUSES = STATUSES;
withdrawalRequestSchema.statics.FLOW = FLOW;

module.exports = mongoose.model('WithdrawalRequest', withdrawalRequestSchema);
