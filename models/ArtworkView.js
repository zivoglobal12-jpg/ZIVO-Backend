const mongoose = require('mongoose');

/**
 * Daily view counts per artwork, written when a buyer opens an artwork page.
 * One row per artwork per day keeps the collection small and makes "views in
 * the last N days" a cheap range query for the seller's analytics.
 */
const artworkViewSchema = new mongoose.Schema(
  {
    artworkId: { type: mongoose.Schema.Types.ObjectId, ref: 'Artwork', required: true },
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seller', default: null, index: true },
    day: { type: String, required: true }, // YYYY-MM-DD (UTC)
    count: { type: Number, default: 0 },
  },
  { timestamps: false }
);

artworkViewSchema.index({ artworkId: 1, day: 1 }, { unique: true });
artworkViewSchema.index({ sellerId: 1, day: 1 });

artworkViewSchema.statics.record = function record(artworkId, sellerId) {
  const day = new Date().toISOString().slice(0, 10);
  return this.updateOne(
    { artworkId, day },
    { $inc: { count: 1 }, $setOnInsert: { sellerId: sellerId || null } },
    { upsert: true }
  );
};

module.exports = mongoose.model('ArtworkView', artworkViewSchema);
