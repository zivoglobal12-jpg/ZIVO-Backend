const mongoose = require('mongoose');

/**
 * Collecting one artwork from its seller and bringing it to the review
 * location. The task ends at `delivered`; whether the artwork passes is a
 * separate ProductPhysicalReview decided by an admin.
 *
 *   pending_assignment → assigned → accepted → arrived → picked_up → delivered
 *            any state before picked_up → cancelled
 */
const TASK_STATUSES = ['pending_assignment', 'assigned', 'accepted', 'arrived', 'picked_up', 'delivered', 'cancelled'];

/** Allowed moves; anything else is refused by the service. */
const TRANSITIONS = {
  pending_assignment: ['assigned', 'cancelled'],
  assigned: ['assigned', 'accepted', 'cancelled'],
  accepted: ['assigned', 'arrived', 'cancelled'],
  arrived: ['assigned', 'picked_up', 'cancelled'],
  picked_up: ['delivered'],
  delivered: [],
  cancelled: [],
};

const historySchema = new mongoose.Schema(
  {
    from: { type: String, default: '' },
    to: { type: String, required: true },
    actorType: { type: String, enum: ['admin', 'delivery', 'system'], required: true },
    actorId: { type: String, default: '' },
    actorName: { type: String, default: '' },
    note: { type: String, default: '' },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const deliveryTaskSchema = new mongoose.Schema(
  {
    taskNumber: { type: String, required: true, unique: true },
    artworkId: { type: mongoose.Schema.Types.ObjectId, ref: 'Artwork', required: true, index: true },
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seller', required: true, index: true },
    deliveryPersonId: { type: mongoose.Schema.Types.ObjectId, ref: 'DeliveryPerson', default: null, index: true },
    status: { type: String, enum: TASK_STATUSES, default: 'pending_assignment', index: true },
    /**
     * The artwork id while the task is live (not cancelled). A unique partial
     * index on it means one artwork can never have two live pickups.
     */
    liveArtworkKey: { type: String, default: null },
    /** Snapshots taken when the task is created, so later profile edits do not rewrite history. */
    artworkSnapshot: {
      title: { type: String, default: '' },
      artistName: { type: String, default: '' },
      imageUrl: { type: String, default: '' },
      priceInr: { type: Number, default: 0 },
    },
    sellerSnapshot: {
      name: { type: String, default: '' },
      phone: { type: String, default: '' },
      email: { type: String, default: '' },
    },
    pickupAddress: {
      line1: { type: String, required: true },
      line2: { type: String, default: '' },
      city: { type: String, required: true },
      state: { type: String, default: '' },
      pincode: { type: String, required: true },
    },
    instructions: { type: String, default: '' },
    adminNotes: { type: String, default: '' },
    scheduledFor: { type: Date, default: null },
    acceptedAt: { type: Date, default: null },
    arrivedAt: { type: Date, default: null },
    pickedUpAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: '' },
    /** Seller credit locked at pickup (price − commission), and the commission used. */
    creditPaise: { type: Number, default: 0, min: 0 },
    commissionPercent: { type: Number, default: 0 },
    pickupProof: [
      {
        url: { type: String, required: true },
        note: { type: String, default: '' },
        uploadedAt: { type: Date, default: Date.now },
        _id: false,
      },
    ],
    history: { type: [historySchema], default: [] },
    createdBy: { type: String, default: '' },
  },
  { timestamps: true }
);

deliveryTaskSchema.index(
  { liveArtworkKey: 1 },
  { unique: true, partialFilterExpression: { liveArtworkKey: { $type: 'string' } } }
);
deliveryTaskSchema.index({ status: 1, createdAt: -1 });

deliveryTaskSchema.statics.STATUSES = TASK_STATUSES;
deliveryTaskSchema.statics.TRANSITIONS = TRANSITIONS;

module.exports = mongoose.model('DeliveryTask', deliveryTaskSchema);
