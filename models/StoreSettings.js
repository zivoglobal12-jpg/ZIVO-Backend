const mongoose = require('mongoose');

/**
 * Storefront settings the admin can change without a redeploy. One document,
 * keyed 'store'. Empty values fall back to the backend environment, so an
 * install that never opens the settings screen behaves exactly as before.
 */
const announcementSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, trim: true, maxlength: 160 },
    link: { type: String, default: '', trim: true },
    isActive: { type: Boolean, default: true },
  },
  { _id: true }
);

const storeSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'store', unique: true },
    /** USD → INR rate for Razorpay charges; null uses USD_TO_INR_RATE from the environment. */
    usdToInrRate: { type: Number, default: null, min: 0 },
    /**
     * 'live': the market rate, refreshed hourly from a public feed (default).
     * 'manual': always use usdToInrRate above.
     * In live mode usdToInrRate is the fallback when the feed is unreachable.
     */
    rateMode: { type: String, enum: ['live', 'manual'], default: 'live' },
    liveUsdToInrRate: { type: Number, default: null },
    liveRateUpdatedAt: { type: Date, default: null },
    liveRateSource: { type: String, default: '' },
    /**
     * Largest single online payment the Razorpay account accepts, in rupees.
     * Checkout refuses above it before calling Razorpay; 0 means no pre-check.
     */
    paymentLimitInr: { type: Number, default: 0, min: 0 },
    /** Kalivo's cut of each sale, in percent; the seller's wallet shows the rest. */
    sellerCommissionPercent: { type: Number, default: 0, min: 0, max: 60 },
    /** Smallest and largest single withdrawal, in rupees; 0 for the maximum means no cap. */
    minWithdrawalInr: { type: Number, default: 100, min: 1 },
    maxWithdrawalInr: { type: Number, default: 0, min: 0 },
    /** Flat fee kept from each withdrawal, in rupees; 0 means free. */
    withdrawalFeeInr: { type: Number, default: 0, min: 0 },
    /** Rotating lines in the storefront's top offer bar. */
    announcements: { type: [announcementSchema], default: [] },
    /** Set once the starter coupons have been created, so deleting them all is permanent. */
    couponsSeeded: { type: Boolean, default: false },
    /** Set once the starter offer-bar lines have been written, so clearing them sticks. */
    announcementsSeeded: { type: Boolean, default: false },
    updatedBy: { type: String, default: '' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('StoreSettings', storeSettingsSchema);
