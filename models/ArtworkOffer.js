const mongoose = require('mongoose');

const OFFER_STATUSES = [
  'pending',
  'countered',
  'accepted',
  'rejected',
  'expired',
  'withdrawn',
];

const OPEN_STATUSES = ['pending', 'countered'];

/**
 * A buyer's negotiation on a single artwork.
 *
 * Deliberately a different model from `BuyerOffer`, despite the similar names:
 * `BuyerOffer` is a promotional banner shown on the storefront. Nothing here
 * reuses the `currentOffer` / `counterOfferCount` / `offerExpiresAt` fields on
 * `Artwork`, which belong to the unrelated seller-to-reviewer review flow.
 */
const artworkOfferSchema = new mongoose.Schema(
  {
    artworkId: { type: mongoose.Schema.Types.ObjectId, ref: 'Artwork', required: true, index: true },
    buyerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Buyer', required: true, index: true },
    // Snapshot of the asking price when the offer was made, so the admin queue can
    // show "offer vs asking" even after the seller changes the list price.
    askingPriceUsd: { type: Number, required: true },
    amountUsd: { type: Number, required: true },
    message: { type: String, default: '' },
    status: { type: String, enum: OFFER_STATUSES, default: 'pending', index: true },
    counterAmountUsd: { type: Number, default: 0 },
    acceptedPriceUsd: { type: Number, default: 0 },
    adminNote: { type: String, default: '' },
    handledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    handledAt: { type: Date, default: null },
    // Buyer response window while pending/countered.
    expiresAt: { type: Date, required: true },
    // After acceptance, the window in which the buyer must complete payment while
    // the artwork stays reserved to them.
    acceptedExpiresAt: { type: Date, default: null },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
    history: [
      {
        from: { type: String, enum: ['buyer', 'admin', 'system'] },
        status: { type: String, enum: OFFER_STATUSES },
        amountUsd: { type: Number, default: 0 },
        message: { type: String, default: '' },
        at: { type: Date, default: Date.now },
        _id: false,
      },
    ],
  },
  { timestamps: true }
);

artworkOfferSchema.index({ buyerId: 1, createdAt: -1 });
artworkOfferSchema.index({ status: 1, createdAt: -1 });
artworkOfferSchema.index({ artworkId: 1, status: 1 });

artworkOfferSchema.statics.OFFER_STATUSES = OFFER_STATUSES;
artworkOfferSchema.statics.OPEN_STATUSES = OPEN_STATUSES;

module.exports = mongoose.model('ArtworkOffer', artworkOfferSchema);
