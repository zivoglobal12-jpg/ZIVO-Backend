const mongoose = require('mongoose');

/**
 * An admin's hands-on inspection of an artwork after a delivery task brought
 * it in. Created automatically when the task is marked delivered.
 *
 *   awaiting_review → under_inspection → approved | rejected
 *
 * `amountPaise` is the seller credit this review controls: locked at pickup,
 * released to the seller on approval, reversed on rejection.
 */
const REVIEW_STATUSES = ['awaiting_review', 'under_inspection', 'approved', 'rejected'];
const NEXT_STEPS = ['return_to_seller', 'resubmission_allowed', 'under_dispute', ''];

const productPhysicalReviewSchema = new mongoose.Schema(
  {
    artworkId: { type: mongoose.Schema.Types.ObjectId, ref: 'Artwork', required: true, index: true },
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seller', required: true, index: true },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'DeliveryTask', required: true, unique: true },
    attempt: { type: Number, default: 1 },
    status: { type: String, enum: REVIEW_STATUSES, default: 'awaiting_review', index: true },
    amountPaise: { type: Number, required: true, min: 0 },
    commissionPercent: { type: Number, default: 0 },
    checklist: {
      matchesListing: { type: Boolean, default: false },
      conditionAsDeclared: { type: Boolean, default: false },
      dimensionsMatch: { type: Boolean, default: false },
      certificatePresent: { type: Boolean, default: false },
      packagingIntact: { type: Boolean, default: false },
    },
    conditionGrade: { type: String, enum: ['', 'excellent', 'good', 'fair', 'poor', 'damaged'], default: '' },
    inspectionNotes: { type: String, default: '' },
    evidence: [{ url: { type: String, required: true }, note: { type: String, default: '' }, _id: false }],
    decisionNote: { type: String, default: '' },
    rejectionReason: { type: String, default: '' },
    nextStep: { type: String, enum: NEXT_STEPS, default: '' },
    inspectionStartedAt: { type: Date, default: null },
    reviewerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    reviewerEmail: { type: String, default: '' },
    decidedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

productPhysicalReviewSchema.statics.STATUSES = REVIEW_STATUSES;
productPhysicalReviewSchema.statics.NEXT_STEPS = NEXT_STEPS;

module.exports = mongoose.model('ProductPhysicalReview', productPhysicalReviewSchema);
