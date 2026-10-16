const mongoose = require('mongoose');

/**
 * The append-only ledger behind SellerWallet. Each row records one movement
 * between buckets (`deltas`, in paise) and why it happened. Rows are never
 * deleted or edited after they are written; a mistake is corrected with a new
 * `adjustment` row.
 *
 * `idempotencyKey` is unique: repeating the same business event (a retried
 * approval, a double-clicked payout) finds the existing row instead of
 * moving money twice.
 */
const TYPES = [
  'product_credit_locked', // pickup confirmed: credit held until review   (+locked)
  'product_credit_released', // review approved: credit becomes withdrawable (-locked +available)
  'product_credit_reversed', // review rejected: credit cancelled            (-locked)
  'withdrawal_reserved', // withdrawal requested                          (-available +reserved)
  'withdrawal_released', // withdrawal rejected / failed, funds back       (-reserved +available)
  'withdrawal_paid', // transfer confirmed by an admin                 (-reserved +withdrawn)
  'adjustment', // audited manual correction
];

const walletTransactionSchema = new mongoose.Schema(
  {
    txnId: { type: String, required: true, unique: true },
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seller', required: true, index: true },
    type: { type: String, enum: TYPES, required: true },
    amountPaise: { type: Number, required: true, min: 0 },
    deltas: {
      locked: { type: Number, default: 0 },
      available: { type: Number, default: 0 },
      reserved: { type: Number, default: 0 },
      withdrawn: { type: Number, default: 0 },
    },
    artworkId: { type: mongoose.Schema.Types.ObjectId, ref: 'Artwork', default: null },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'DeliveryTask', default: null },
    reviewId: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductPhysicalReview', default: null },
    withdrawalId: { type: mongoose.Schema.Types.ObjectId, ref: 'WithdrawalRequest', default: null },
    idempotencyKey: { type: String, required: true, unique: true },
    remarks: { type: String, default: '' },
    actorType: { type: String, enum: ['admin', 'delivery', 'seller', 'system'], default: 'system' },
    actorId: { type: String, default: '' },
    /** Balances right after this movement, for audit. */
    balanceAfter: {
      locked: { type: Number, default: 0 },
      available: { type: Number, default: 0 },
      reserved: { type: Number, default: 0 },
      withdrawn: { type: Number, default: 0 },
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

walletTransactionSchema.index({ sellerId: 1, createdAt: -1 });
walletTransactionSchema.statics.TYPES = TYPES;

// The ledger is append-only.
for (const op of ['deleteOne', 'deleteMany', 'findOneAndDelete', 'findOneAndUpdate', 'updateOne', 'updateMany']) {
  walletTransactionSchema.pre(op, function blockMutation() {
    throw new Error('Wallet transactions are append-only');
  });
}

module.exports = mongoose.model('WalletTransaction', walletTransactionSchema);
