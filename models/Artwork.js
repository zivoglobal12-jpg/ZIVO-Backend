const mongoose = require('mongoose');

const artworkSchema = new mongoose.Schema({
  sellerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Seller',
    required: true
  },
  title: { type: String, required: true },
  artistName: { type: String, required: true },
  category: { type: String, required: true },
  medium: { type: String, required: true },
  dimensions: { type: String, required: true },
  year: { type: String, required: true },
  description: { type: String, default: '' },
  condition: { type: String, default: '' },
  provenance: { type: String, default: '' },
  certificateNumber: { type: String, default: '' },
  notes: { type: String, default: '' },
  price: { type: Number, required: true },
  estimatedValue: { type: Number, default: 0 },
  minPrice: { type: Number, default: 0 },
  maxPrice: { type: Number, default: 0 },
  priceReasoning: { type: String, default: '' },
  imageUrl: { type: String, required: true },
  additionalImages: [{ type: String }],
  certificateUrl: { type: String, default: '' },
  videoUrl: { type: String, default: '' },
  location: { type: String, default: '' },
  locationType: { type: String, enum: ['live', 'custom', ''], default: 'live' },
  videos: [{
    title: { type: String },
    url: { type: String },
    duration: { type: String },
    thumbnail: { type: String }
  }],
  reviewerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Reviewer',
    default: null
  },
  assignmentExpiresAt: {
    type: Date,
    default: null
  },
  currentOffer: { type: Number, default: 0 },
  counterOfferCount: { type: Number, default: 0 },
  offerExpiresAt: { type: Date, default: null },
  reviewerNotes: { type: String, default: '' },
  // Buyer-commerce reservation. `reserved` is held between checkout and payment
  // capture so two buyers can never purchase the same one-of-a-kind piece.
  reservedForBuyerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Buyer',
    default: null
  },
  reservedUntil: { type: Date, default: null },
  // The buyer storefront. Nothing reaches buyers until the admin has bought the
  // piece, set Kalivo's selling price and published it from Products.
  // No defaults on purpose: older documents simply lack these fields.
  storefront: {
    published: { type: Boolean },
    priceInr: { type: Number, min: 0 },
    purchased: { type: Boolean },
    purchasedVia: { type: String, enum: ['pickup', 'manual', 'legacy'] },
    purchasedAt: { type: Date },
    publishedAt: { type: Date },
    publishedBy: { type: String },
    unpublishedAt: { type: Date },
    adminNotes: { type: String }
  },
  // What the seller entered in the upload wizard, kept as sent: the live
  // estimatedValue / minPrice fields are later overwritten by the reviewer.
  sellerSubmission: {
    askingPriceInr: { type: Number },
    estimatedValueInr: { type: Number },
    minPriceInr: { type: Number },
    location: { type: String },
    locationType: { type: String },
    submittedAt: { type: Date }
  },
  // The reviewer's five-step report (authenticity, pricing, recommendation, offer).
  reviewReport: { type: mongoose.Schema.Types.Mixed, default: undefined },
  // Warehouse detailing: Kalivo's own photo/video shoot and listing copy.
  // Buyers see only this; it is copied onto the public fields when published
  // (utils/productDetailing). Shape is validated there.
  detailing: { type: mongoose.Schema.Types.Mixed, default: undefined },
  // The seller's own listing (title, photos, video …) saved before the public
  // fields are replaced with the warehouse detailing.
  sellerOriginal: { type: mongoose.Schema.Types.Mixed, default: undefined },
  // The seller's wallet credit for this artwork (one per artwork, whichever path created it).
  sellerCredit: {
    status: { type: String, enum: ['locked', 'released', 'reversed'] },
    amountPaise: { type: Number },
    commissionPercent: { type: Number },
    lockedVia: { type: String, enum: ['listing', 'pickup'] },
    lockedAt: { type: Date },
    releasedAt: { type: Date },
    releasedVia: { type: String }
  },
  // Seller ↔ reviewer price conversation, oldest first.
  negotiation: [{
    by: { type: String, enum: ['seller', 'reviewer', 'ai', 'system'] },
    action: { type: String },
    amount: { type: Number },
    note: { type: String, default: '' },
    at: { type: Date, default: Date.now },
    _id: false
  }],
  // Kalivo buying the physical piece from the seller (pickup → inspection).
  // Kept apart from `status`, which is about the storefront listing.
  acquisition: {
    status: {
      type: String,
      enum: ['none', 'pickup_scheduled', 'picked_up', 'awaiting_review', 'approved', 'rejected'],
      default: 'none'
    },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'DeliveryTask', default: null },
    reviewId: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductPhysicalReview', default: null },
    updatedAt: { type: Date, default: null }
  },
  status: {
    type: String,
    enum: ['pending_review', 'under_review', 'active', 'reserved', 'sold', 'rejected', 'awaiting_seller_response', 'counter_offer_under_review'],
    default: 'pending_review'
  }
}, { timestamps: true });

artworkSchema.index({ status: 1, createdAt: -1 });
artworkSchema.index({ status: 1, category: 1, price: 1 });
artworkSchema.index({ reservedForBuyerId: 1, status: 1 });

module.exports = mongoose.model('Artwork', artworkSchema);
