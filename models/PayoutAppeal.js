const mongoose = require('mongoose');

/**
 * A seller asking Kalivo to unlock the credit held for one artwork (locked in
 * their wallet when the artwork was listed on the buyer storefront).
 *
 *   pending → approved        credit moves locked → available
 *   pending → rejected        stays locked; reason shown to the seller
 *   pending → info_requested  seller edits and submits again (back to pending)
 *
 * Bank details are encrypted at rest (utils/bankDetails) and shown masked.
 */
const STATUSES = ['pending', 'approved', 'rejected', 'info_requested'];

const payoutAppealSchema = new mongoose.Schema(
  {
    appealNumber: { type: String, required: true, unique: true },
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seller', required: true, index: true },
    artworkId: { type: mongoose.Schema.Types.ObjectId, ref: 'Artwork', required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    status: { type: String, enum: STATUSES, default: 'pending', index: true },
    bank: {
      accountHolder: { type: String, required: true },
      accountNumberEncrypted: { type: String, required: true },
      accountLast4: { type: String, required: true },
      ifsc: { type: String, required: true },
      bankName: { type: String, default: '' },
    },
    sellerNotes: { type: String, required: true },
    adminRemarks: { type: String, default: '' },
    decidedAt: { type: Date, default: null },
    decidedBy: { type: String, default: '' },
    history: [
      {
        to: String,
        by: { type: String, enum: ['seller', 'admin'] },
        name: String,
        note: String,
        at: { type: Date, default: Date.now },
        _id: false,
      },
    ],
  },
  { timestamps: true }
);

// One appeal per artwork credit; a rejected or info-requested appeal is edited and resubmitted.
payoutAppealSchema.index({ artworkId: 1 }, { unique: true });
payoutAppealSchema.statics.STATUSES = STATUSES;

module.exports = mongoose.model('PayoutAppeal', payoutAppealSchema);
