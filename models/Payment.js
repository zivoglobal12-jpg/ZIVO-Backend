const mongoose = require('mongoose');

const PAYMENT_STATUSES = ['created', 'captured', 'failed', 'refunded', 'partially_refunded'];

const paymentSchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, default: '' },
    buyerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Buyer', required: true, index: true },
    gateway: { type: String, default: 'razorpay' },
    gatewayOrderId: { type: String, default: '', index: true },
    gatewayPaymentId: { type: String, default: '', index: true },
    gatewayRefundId: { type: String, default: '' },
    gatewaySignature: { type: String, default: '' },
    // Stored in the gateway's minor units (paise for INR, cents for USD) so no
    // floating-point rounding can drift the captured amount away from what was charged.
    amountMinor: { type: Number, required: true },
    currency: { type: String, required: true },
    amountUsd: { type: Number, required: true },
    fxRate: { type: Number, default: 0 },
    method: { type: String, default: '' },
    status: { type: String, enum: PAYMENT_STATUSES, default: 'created', index: true },
    failureReason: { type: String, default: '' },
    capturedAt: { type: Date, default: null },
    refundedAt: { type: Date, default: null },
    // The verified webhook payload, kept so a disputed charge can be reconciled
    // against exactly what Razorpay told us rather than a re-fetch of mutable state.
    events: [
      {
        event: { type: String },
        at: { type: Date, default: Date.now },
        payload: { type: mongoose.Schema.Types.Mixed },
        _id: false,
      },
    ],
  },
  { timestamps: true }
);

paymentSchema.statics.PAYMENT_STATUSES = PAYMENT_STATUSES;

module.exports = mongoose.model('Payment', paymentSchema);
