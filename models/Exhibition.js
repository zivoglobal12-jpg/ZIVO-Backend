const mongoose = require('mongoose');

/**
 * A curated exhibition created by the admin. Sellers submit their live
 * artworks as entries; the admin accepts or rejects each one.
 *
 * Whether an exhibition is upcoming, open, live or completed is derived from
 * its dates rather than stored, so it can never go stale.
 */
const ENTRY_STATUSES = ['pending', 'accepted', 'rejected', 'withdrawn'];

const entrySchema = new mongoose.Schema(
  {
    artworkId: { type: mongoose.Schema.Types.ObjectId, ref: 'Artwork', required: true },
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seller', required: true },
    status: { type: String, enum: ENTRY_STATUSES, default: 'pending' },
    note: { type: String, default: '' },
    submittedAt: { type: Date, default: Date.now },
    decidedAt: { type: Date, default: null },
  },
  { _id: true }
);

const exhibitionSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    theme: { type: String, default: '', trim: true },
    description: { type: String, default: '' },
    venue: { type: String, default: 'Online showroom', trim: true },
    curatorName: { type: String, default: '', trim: true },
    coverImageUrl: { type: String, default: '' },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    /** Last day sellers may submit; defaults to the start date. */
    submissionDeadline: { type: Date, default: null },
    /** Minimum listing price for an entry; 0 means any price. */
    minPrice: { type: Number, default: 0, min: 0 },
    maxEntriesPerSeller: { type: Number, default: 5, min: 1 },
    isPublished: { type: Boolean, default: false, index: true },
    entries: { type: [entrySchema], default: [] },
    createdBy: { type: String, default: '' },
  },
  { timestamps: true }
);

exhibitionSchema.index({ 'entries.sellerId': 1 });
exhibitionSchema.statics.ENTRY_STATUSES = ENTRY_STATUSES;

/** upcoming (taking entries) → live → completed, from the dates alone. */
exhibitionSchema.methods.phase = function phase(now = new Date()) {
  if (now > this.endsAt) return 'completed';
  if (now >= this.startsAt) return 'live';
  return 'upcoming';
};

exhibitionSchema.methods.acceptsEntries = function acceptsEntries(now = new Date()) {
  const deadline = this.submissionDeadline || this.startsAt;
  return this.isPublished && now <= deadline && now <= this.endsAt;
};

module.exports = mongoose.model('Exhibition', exhibitionSchema);
