const mongoose = require('mongoose');

/**
 * A storefront coupon code, managed from the SELL admin panel.
 *
 * Usage is not stored as a counter: it is counted from the orders that carry
 * the code, so a failed or expired checkout never burns a use and the two
 * payment-confirmation paths (checkout verify, webhook) need no extra bookkeeping.
 */
const couponSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      match: [/^[A-Z0-9_-]{3,40}$/, 'Codes may only use letters, numbers, - and _ (3–40 characters)'],
    },
    label: { type: String, default: '', trim: true, maxlength: 120 },
    type: { type: String, enum: ['percent', 'flat'], default: 'percent' },
    /** Percent (1–90) or a flat USD amount, depending on `type`. */
    value: { type: Number, required: true, min: 0 },
    minSubtotalUsd: { type: Number, default: 0, min: 0 },
    /** Caps a percent discount; 0 means uncapped. */
    maxDiscountUsd: { type: Number, default: 0, min: 0 },
    startsAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    /** Total uses across all buyers; 0 means unlimited. */
    usageLimit: { type: Number, default: 0, min: 0 },
    /** Uses per buyer account; 0 means unlimited. */
    perBuyerLimit: { type: Number, default: 0, min: 0 },
    isActive: { type: Boolean, default: true, index: true },
    /** Listed in the storefront's offers bar and panel. A private code still works when typed. */
    isPublic: { type: Boolean, default: true },
    updatedBy: { type: String, default: '' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Coupon', couponSchema);
