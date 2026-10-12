const mongoose = require('mongoose');

const NOTIFICATION_KINDS = [
  'order',
  'payment',
  'offer',
  'shipping',
  'account',
  'system',
];

/**
 * Per-buyer notification feed. Previously read-state lived inside a single
 * shared `AppContent.data.notifications[]` document, so one buyer marking a
 * message read marked it read for everyone; these rows are owned by `buyerId`.
 */
const buyerNotificationSchema = new mongoose.Schema(
  {
    buyerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Buyer', required: true, index: true },
    kind: { type: String, enum: NOTIFICATION_KINDS, default: 'system' },
    title: { type: String, required: true },
    body: { type: String, default: '' },
    link: { type: String, default: '' },
    read: { type: Boolean, default: false },
    readAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

buyerNotificationSchema.index({ buyerId: 1, read: 1, createdAt: -1 });

buyerNotificationSchema.statics.NOTIFICATION_KINDS = NOTIFICATION_KINDS;

buyerNotificationSchema.statics.notify = async function notify(buyerId, { kind, title, body, link }) {
  if (!buyerId || !title) return null;
  try {
    return await this.create({ buyerId, kind, title, body, link });
  } catch (error) {
    // A notification is a convenience layer; losing one must not fail the order
    // or offer that triggered it.
    console.error('[notification] create failed:', error.message);
    return null;
  }
};

module.exports = mongoose.model('BuyerNotification', buyerNotificationSchema);
