const mongoose = require('mongoose');

const ORDER_STATUSES = [
  'pending_payment',
  'payment_failed',
  'confirmed',
  'processing',
  'packed',
  'shipped',
  'delivered',
  'completed',
  'cancelled',
  'return_requested',
  'returned',
  'refunded',
];

const CANCELLABLE_STATUSES = [
  'pending_payment',
  'payment_failed',
  'confirmed',
  'processing',
  'packed',
];

const RETURNABLE_STATUSES = ['delivered', 'completed'];

/**
 * A single numbered counter document, incremented atomically. Deliberately not
 * `countDocuments() + 1`, which races under serverless concurrency and can hand
 * two orders the same number.
 */
const CounterSchema = new mongoose.Schema({
  _id: { type: String },
  seq: { type: Number, default: 0 },
});
const Counter = mongoose.models.OrderCounter || mongoose.model('OrderCounter', CounterSchema);

const orderItemSchema = new mongoose.Schema(
  {
    // Every field below is snapshotted at checkout. An artwork is a one-of-a-kind
    // piece whose title, price or image may change or be deleted later; the order
    // and its invoice must keep showing what the buyer actually bought.
    artworkId: { type: mongoose.Schema.Types.ObjectId, ref: 'Artwork', required: true },
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seller', default: null },
    title: { type: String, required: true },
    artistName: { type: String, default: '' },
    category: { type: String, default: '' },
    medium: { type: String, default: '' },
    dimensions: { type: String, default: '' },
    year: { type: String, default: '' },
    condition: { type: String, default: '' },
    certificateNumber: { type: String, default: '' },
    imageUrl: { type: String, default: '' },
    priceUsd: { type: Number, required: true },
    /** Seller's earning for this line in rupees (the listing price, or an agreed price converted). */
    priceInr: { type: Number, default: null },
  },
  { _id: false }
);

const addressSchema = new mongoose.Schema(
  {
    label: { type: String, default: 'Home' },
    recipient: { type: String, required: true },
    phone: { type: String, default: '' },
    line1: { type: String, required: true },
    line2: { type: String, default: '' },
    city: { type: String, required: true },
    state: { type: String, default: '' },
    postalCode: { type: String, required: true },
    country: { type: String, default: 'United States' },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderNumber: { type: String, required: true, unique: true, index: true },
    buyerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Buyer', required: true, index: true },
    items: {
      type: [orderItemSchema],
      validate: [(v) => v.length > 0, 'An order needs at least one artwork'],
    },
    amounts: {
      subtotalUsd: { type: Number, required: true },
      shippingUsd: { type: Number, default: 0 },
      taxUsd: { type: Number, default: 0 },
      discountUsd: { type: Number, default: 0 },
      totalUsd: { type: Number, required: true },
      chargeMinor: { type: Number, default: 0 },
      currency: { type: String, default: 'INR' },
      fxRate: { type: Number, default: 0 },
    },
    shippingAddress: { type: addressSchema, required: true },
    billingAddress: { type: addressSchema, default: null },
    promoCode: { type: String, default: '' },
    status: { type: String, enum: ORDER_STATUSES, default: 'pending_payment', index: true },
    timeline: [
      {
        status: { type: String, enum: ORDER_STATUSES },
        note: { type: String, default: '' },
        at: { type: Date, default: Date.now },
        by: { type: String, default: 'system' },
        _id: false,
      },
    ],
    payment: {
      gateway: { type: String, default: 'razorpay' },
      gatewayOrderId: { type: String, default: '', index: true },
      gatewayPaymentId: { type: String, default: '' },
      gatewaySignature: { type: String, default: '' },
      paidAt: { type: Date, default: null },
    },
    refund: {
      status: {
        type: String,
        enum: ['none', 'requested', 'processing', 'refunded', 'failed'],
        default: 'none',
      },
      gatewayRefundId: { type: String, default: '' },
      amountMinor: { type: Number, default: 0 },
      reason: { type: String, default: '' },
      at: { type: Date, default: null },
    },
    tracking: {
      carrier: { type: String, default: '' },
      awb: { type: String, default: '' },
      shippedAt: { type: Date, default: null },
      deliveredAt: { type: Date, default: null },
    },
    cancelReason: { type: String, default: '' },
    cancelledAt: { type: Date, default: null },
    returnReason: { type: String, default: '' },
    returnRequestedAt: { type: Date, default: null },
    buyerNotes: { type: String, default: '' },
    expiresAt: { type: Date, default: null },
  },
  { timestamps: true }
);

orderSchema.index({ buyerId: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });

orderSchema.statics.CANCELLABLE_STATUSES = CANCELLABLE_STATUSES;
orderSchema.statics.RETURNABLE_STATUSES = RETURNABLE_STATUSES;
orderSchema.statics.ORDER_STATUSES = ORDER_STATUSES;

orderSchema.statics.nextOrderNumber = async function nextOrderNumber() {
  const counter = await Counter.findByIdAndUpdate(
    'order',
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return `KAL-${String(counter.seq).padStart(6, '0')}`;
};

module.exports = mongoose.model('Order', orderSchema);
