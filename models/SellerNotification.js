const mongoose = require('mongoose');

/**
 * Per-seller in-app notifications (pickups, reviews, withdrawals). The older
 * AppContent notifications are broadcasts to everyone; these belong to one
 * seller. Email/SMS delivery is not wired yet.
 */
const KINDS = ['pickup', 'review', 'wallet', 'withdrawal', 'system'];

const sellerNotificationSchema = new mongoose.Schema(
  {
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seller', required: true, index: true },
    kind: { type: String, enum: KINDS, default: 'system' },
    title: { type: String, required: true },
    body: { type: String, default: '' },
    link: { type: String, default: '' },
    read: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

sellerNotificationSchema.index({ sellerId: 1, createdAt: -1 });

/** Never let a notification failure undo the business action that triggered it. */
sellerNotificationSchema.statics.notify = async function notify(sellerId, { kind, title, body, link }) {
  if (!sellerId || !title) return null;
  try {
    return await this.create({ sellerId, kind, title, body, link });
  } catch (error) {
    console.error('[seller-notification] failed:', error.message);
    return null;
  }
};

module.exports = mongoose.model('SellerNotification', sellerNotificationSchema);
