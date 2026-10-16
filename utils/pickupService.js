const mongoose = require('mongoose');
const Artwork = require('../models/Artwork');
const Seller = require('../models/Seller');
const DeliveryPerson = require('../models/DeliveryPerson');
const DeliveryTask = require('../models/DeliveryTask');
const ProductPhysicalReview = require('../models/ProductPhysicalReview');
const SellerNotification = require('../models/SellerNotification');
const { getStoreSettings } = require('./storeSettings');
const { rupeesToPaise, percentOf, paiseToRupees } = require('./money');
const { WalletError, newId, withTransaction, applyMovement, audit } = require('./walletService');

/**
 * Kalivo buying an artwork from its seller:
 *
 *   admin creates task → courier accepts → arrives → photographs + confirms
 *   pickup (seller credit LOCKED) → delivers to the review location (review
 *   opened) → admin approves (credit AVAILABLE) or rejects (credit REVERSED).
 *
 * Each step checks the current state inside a transaction and writes history,
 * audit and ledger rows together. Seller notifications go out after commit.
 */

const ELIGIBLE_ARTWORK_STATUSES = ['active'];
const ACTOR_TYPES = ['admin', 'delivery', 'system'];

function fail(message, status = 400) {
  return new WalletError(message, status);
}

function rupees(paise) {
  return `₹${paiseToRupees(paise).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function actorFields(actor) {
  return {
    actorType: ACTOR_TYPES.includes(actor?.type) ? actor.type : 'system',
    actorId: String(actor?.id || ''),
    actorName: actor?.name || '',
  };
}

function pushHistory(task, to, actor, note = '') {
  task.history.push({ from: task.status, to, ...actorFields(actor), note, at: new Date() });
}

function assertTransition(task, to) {
  const allowed = DeliveryTask.TRANSITIONS[task.status] || [];
  if (!allowed.includes(to)) {
    throw fail(`A ${task.status.replace(/_/g, ' ')} task cannot move to ${to.replace(/_/g, ' ')}`, 409);
  }
}

function cleanAddress(input = {}) {
  const address = {
    line1: String(input.line1 || '').trim(),
    line2: String(input.line2 || '').trim(),
    city: String(input.city || '').trim(),
    state: String(input.state || '').trim(),
    pincode: String(input.pincode || '').trim(),
  };
  if (!address.line1 || !address.city) throw fail('Pickup address needs a street line and a city');
  if (!/^\d{6}$/.test(address.pincode)) throw fail('Pickup pincode must be 6 digits');
  return address;
}

async function activePerson(id, session) {
  if (!mongoose.isValidObjectId(id)) throw fail('Choose a delivery person');
  const person = await DeliveryPerson.findById(id).session(session);
  if (!person) throw fail('Delivery person not found', 404);
  if (!person.isActive) throw fail('That delivery person is inactive');
  return person;
}

/** Can a new pickup be created for this artwork? Returns the attempt number. */
async function pickupAttempt(artwork, session) {
  const previous = await ProductPhysicalReview.find({ artworkId: artwork._id })
    .sort({ createdAt: -1 })
    .session(session);
  const last = previous[0];
  if (last && last.status !== 'rejected') {
    throw fail('This artwork already has a physical review in progress or approved', 409);
  }
  if (last && last.nextStep !== 'resubmission_allowed') {
    throw fail('This artwork was rejected at inspection and is not open for resubmission', 409);
  }
  if (!last && !ELIGIBLE_ARTWORK_STATUSES.includes(artwork.status)) {
    throw fail('Only artworks whose offer the seller accepted (active) can be collected', 409);
  }
  return previous.length + 1;
}

async function createTask(actor, body) {
  const { artworkId, deliveryPersonId, instructions, adminNotes, scheduledFor } = body || {};
  if (!mongoose.isValidObjectId(artworkId)) throw fail('Choose an artwork');
  const pickupAddress = cleanAddress(body.pickupAddress);
  const when = scheduledFor ? new Date(scheduledFor) : null;
  if (when && Number.isNaN(when.getTime())) throw fail('Scheduled date is not valid');

  const result = await withTransaction(async (session) => {
    const artwork = await Artwork.findById(artworkId).session(session);
    if (!artwork) throw fail('Artwork not found', 404);
    if (body.sellerId && String(body.sellerId) !== String(artwork.sellerId)) {
      throw fail('That artwork does not belong to the chosen seller');
    }
    const seller = await Seller.findById(artwork.sellerId).session(session);
    if (!seller) throw fail('Seller not found', 404);

    const live = await DeliveryTask.findOne({ liveArtworkKey: String(artwork._id) }).session(session);
    if (live) throw fail(`This artwork already has an active pickup task (${live.taskNumber})`, 409);
    const attempt = await pickupAttempt(artwork, session);

    const person = deliveryPersonId ? await activePerson(deliveryPersonId, session) : null;
    const task = new DeliveryTask({
      taskNumber: newId('PU'),
      artworkId: artwork._id,
      sellerId: seller._id,
      deliveryPersonId: person?._id || null,
      status: 'pending_assignment',
      liveArtworkKey: String(artwork._id),
      artworkSnapshot: {
        title: artwork.title,
        artistName: artwork.artistName,
        imageUrl: artwork.imageUrl,
        priceInr: artwork.price,
      },
      sellerSnapshot: { name: seller.name, phone: seller.phone, email: seller.email },
      pickupAddress,
      instructions: String(instructions || '').trim(),
      adminNotes: String(adminNotes || '').trim(),
      scheduledFor: when,
      createdBy: actor?.name || '',
      history: [{ from: '', to: 'pending_assignment', ...actorFields(actor), note: attempt > 1 ? `Resubmission, attempt ${attempt}` : 'Task created' }],
    });
    if (person) {
      pushHistory(task, 'assigned', actor, `Assigned to ${person.name}`);
      task.status = 'assigned';
    }
    await task.save({ session });

    artwork.acquisition = { status: 'pickup_scheduled', taskId: task._id, reviewId: null, updatedAt: new Date() };
    await artwork.save({ session });

    await audit(session, {
      entityType: 'DeliveryTask',
      entityId: task._id,
      action: 'create',
      toStatus: task.status,
      ...actorFields(actor),
      meta: { artworkId: String(artwork._id), attempt },
    });
    return task;
  }).catch((error) => {
    if (error?.code === 11000) throw fail('This artwork already has an active pickup task', 409);
    throw error;
  });

  await SellerNotification.notify(result.sellerId, {
    kind: 'pickup',
    title: 'Pickup scheduled',
    body: `Kalivo will collect "${result.artworkSnapshot.title}" from ${result.pickupAddress.city}.${
      result.scheduledFor ? ` Planned for ${result.scheduledFor.toDateString()}.` : ''
    }`,
  });
  return result;
}

/** Load a task inside the session and run `change(task, session)`. */
async function mutateTask(taskId, actor, change, { auditAction } = {}) {
  if (!mongoose.isValidObjectId(taskId)) throw fail('Task not found', 404);
  return withTransaction(async (session) => {
    const task = await DeliveryTask.findById(taskId).session(session);
    if (!task) throw fail('Task not found', 404);
    const from = task.status;
    const extra = await change(task, session);
    await task.save({ session });
    await audit(session, {
      entityType: 'DeliveryTask',
      entityId: task._id,
      action: auditAction || task.status,
      fromStatus: from,
      toStatus: task.status,
      ...actorFields(actor),
      reason: extra?.reason || '',
    });
    return { task, ...extra };
  });
}

function assertCourier(task, actor) {
  if (actor?.type !== 'delivery') return;
  if (!task.deliveryPersonId || String(task.deliveryPersonId) !== String(actor.id)) {
    throw fail('This task is not assigned to you', 403);
  }
}

async function assignTask(taskId, actor, deliveryPersonId) {
  return mutateTask(
    taskId,
    actor,
    async (task, session) => {
      assertTransition(task, 'assigned');
      const person = await activePerson(deliveryPersonId, session);
      const reassign = Boolean(task.deliveryPersonId);
      if (reassign && String(task.deliveryPersonId) === String(person._id)) {
        throw fail('The task is already assigned to this person', 409);
      }
      pushHistory(task, 'assigned', actor, `${reassign ? 'Reassigned' : 'Assigned'} to ${person.name}`);
      task.deliveryPersonId = person._id;
      task.status = 'assigned';
      task.acceptedAt = null;
      task.arrivedAt = null;
    },
    { auditAction: 'assign' }
  );
}

async function cancelTask(taskId, actor, reason) {
  const why = String(reason || '').trim();
  if (why.length < 3) throw fail('A cancellation reason is required');
  const { task } = await mutateTask(
    taskId,
    actor,
    async (t, session) => {
      assertTransition(t, 'cancelled');
      pushHistory(t, 'cancelled', actor, why);
      t.status = 'cancelled';
      t.cancelReason = why;
      t.cancelledAt = new Date();
      t.liveArtworkKey = null;
      await Artwork.updateOne(
        { _id: t.artworkId, 'acquisition.taskId': t._id },
        { $set: { 'acquisition.status': 'none', 'acquisition.taskId': null, 'acquisition.updatedAt': new Date() } },
        { session }
      );
      return { reason: why };
    },
    { auditAction: 'cancel' }
  );
  await SellerNotification.notify(task.sellerId, {
    kind: 'pickup',
    title: 'Pickup cancelled',
    body: `The pickup for "${task.artworkSnapshot.title}" was cancelled: ${why}`,
  });
  return task;
}

async function acceptTask(taskId, actor) {
  const { task } = await mutateTask(taskId, actor, async (t) => {
    assertCourier(t, actor);
    if (t.status === 'accepted') return; // already done; repeat is harmless
    assertTransition(t, 'accepted');
    pushHistory(t, 'accepted', actor, 'Courier accepted the pickup');
    t.status = 'accepted';
    t.acceptedAt = new Date();
  });
  return task;
}

async function markArrived(taskId, actor) {
  const { task } = await mutateTask(taskId, actor, async (t) => {
    assertCourier(t, actor);
    if (t.status === 'arrived') return;
    assertTransition(t, 'arrived');
    pushHistory(t, 'arrived', actor, 'Courier reached the pickup address');
    t.status = 'arrived';
    t.arrivedAt = new Date();
  });
  return task;
}

async function addPickupProof(taskId, actor, { url, note }) {
  if (!/^https:\/\//i.test(String(url || ''))) throw fail('Upload a photo of the artwork first');
  const { task } = await mutateTask(
    taskId,
    actor,
    async (t) => {
      assertCourier(t, actor);
      if (!['arrived', 'picked_up'].includes(t.status)) throw fail('Photos can be added once the courier has arrived', 409);
      if (t.pickupProof.length >= 8) throw fail('A task can hold at most 8 pickup photos');
      t.pickupProof.push({ url, note: String(note || '').trim(), uploadedAt: new Date() });
    },
    { auditAction: 'pickup_proof' }
  );
  return task;
}

/**
 * The seller has handed the artwork over: lock the seller's credit.
 * Credit = accepted price (₹) − Kalivo commission, decided now and stored.
 */
async function confirmPickup(taskId, actor) {
  const settings = await getStoreSettings();
  const commissionPercent = Number(settings.sellerCommissionPercent) || 0;
  const result = await mutateTask(
    taskId,
    actor,
    async (t, session) => {
      assertCourier(t, actor);
      if (t.status === 'picked_up') return { alreadyDone: true };
      assertTransition(t, 'picked_up');
      if (!t.pickupProof.length) throw fail('Add at least one pickup photo before confirming');

      const artwork = await Artwork.findById(t.artworkId).session(session);
      if (!artwork) throw fail('Artwork not found', 404);
      const grossPaise = rupeesToPaise(artwork.price);
      if (!Number.isSafeInteger(grossPaise) || grossPaise <= 0) throw fail('The artwork has no valid accepted price', 409);
      const creditPaise = grossPaise - percentOf(grossPaise, commissionPercent);

      pushHistory(t, 'picked_up', actor, 'Collected from the seller');
      t.status = 'picked_up';
      t.pickedUpAt = new Date();
      t.creditPaise = creditPaise;
      t.commissionPercent = commissionPercent;

      if (creditPaise > 0) {
        await applyMovement(session, {
          sellerId: t.sellerId,
          type: 'product_credit_locked',
          amountPaise: creditPaise,
          idempotencyKey: `pickup-lock:${t._id}`,
          refs: { artworkId: t.artworkId, taskId: t._id },
          remarks: `Pickup ${t.taskNumber}: ${t.artworkSnapshot.title} (${commissionPercent}% commission)`,
          actorType: actorFields(actor).actorType,
          actorId: actorFields(actor).actorId,
        });
      }
      artwork.acquisition.status = 'picked_up';
      artwork.acquisition.updatedAt = new Date();
      await artwork.save({ session });
      return { creditPaise };
    },
    { auditAction: 'pickup_confirmed' }
  );

  if (!result.alreadyDone) {
    await SellerNotification.notify(result.task.sellerId, {
      kind: 'pickup',
      title: 'Artwork collected',
      body: `"${result.task.artworkSnapshot.title}" was collected. ${rupees(result.creditPaise)} is held in your wallet until it passes inspection.`,
    });
  }
  return result.task;
}

/** The artwork reached the review location; open its physical review. */
async function markDelivered(taskId, actor) {
  const result = await mutateTask(
    taskId,
    actor,
    async (t, session) => {
      assertCourier(t, actor);
      if (t.status === 'delivered') return { alreadyDone: true };
      assertTransition(t, 'delivered');
      pushHistory(t, 'delivered', actor, 'Delivered to the review location');
      t.status = 'delivered';
      t.deliveredAt = new Date();
      // The task is finished; a resubmission may later need a new one.
      t.liveArtworkKey = null;

      const attempt = (await ProductPhysicalReview.countDocuments({ artworkId: t.artworkId }).session(session)) + 1;
      const [review] = await ProductPhysicalReview.create(
        [
          {
            artworkId: t.artworkId,
            sellerId: t.sellerId,
            taskId: t._id,
            attempt,
            amountPaise: t.creditPaise || 0,
            commissionPercent: t.commissionPercent || 0,
          },
        ],
        { session }
      );
      await Artwork.updateOne(
        { _id: t.artworkId },
        { $set: { 'acquisition.status': 'awaiting_review', 'acquisition.reviewId': review._id, 'acquisition.updatedAt': new Date() } },
        { session }
      );
      return { review };
    },
    { auditAction: 'delivered' }
  );
  if (!result.alreadyDone) {
    await SellerNotification.notify(result.task.sellerId, {
      kind: 'review',
      title: 'Inspection pending',
      body: `"${result.task.artworkSnapshot.title}" reached our review location and is waiting for physical inspection.`,
    });
  }
  return result.task;
}

/* ───────────────────────────── Physical review ───────────────────────────── */

const CHECKLIST_KEYS = ['matchesListing', 'conditionAsDeclared', 'dimensionsMatch', 'certificatePresent', 'packagingIntact'];
const GRADES = ['', 'excellent', 'good', 'fair', 'poor', 'damaged'];

function applyInspection(review, body = {}) {
  if (body.checklist && typeof body.checklist === 'object') {
    for (const key of CHECKLIST_KEYS) {
      if (key in body.checklist) review.checklist[key] = Boolean(body.checklist[key]);
    }
  }
  if (body.conditionGrade !== undefined) {
    if (!GRADES.includes(body.conditionGrade)) throw fail('Unknown condition grade');
    review.conditionGrade = body.conditionGrade;
  }
  if (body.inspectionNotes !== undefined) review.inspectionNotes = String(body.inspectionNotes).trim().slice(0, 4000);
}

async function mutateReview(reviewId, actor, change, auditAction) {
  if (!mongoose.isValidObjectId(reviewId)) throw fail('Review not found', 404);
  return withTransaction(async (session) => {
    const review = await ProductPhysicalReview.findById(reviewId).session(session);
    if (!review) throw fail('Review not found', 404);
    const from = review.status;
    const extra = (await change(review, session)) || {};
    await review.save({ session });
    await audit(session, {
      entityType: 'ProductPhysicalReview',
      entityId: review._id,
      action: auditAction,
      fromStatus: from,
      toStatus: review.status,
      ...actorFields(actor),
      reason: extra.reason || '',
    });
    return { review, ...extra };
  });
}

async function saveInspection(reviewId, actor, body) {
  const { review } = await mutateReview(
    reviewId,
    actor,
    async (r) => {
      if (!['awaiting_review', 'under_inspection'].includes(r.status)) throw fail('This review is already decided', 409);
      if (r.status === 'awaiting_review') {
        r.status = 'under_inspection';
        r.inspectionStartedAt = new Date();
      }
      applyInspection(r, body);
    },
    'inspection_saved'
  );
  return review;
}

async function approveReview(reviewId, actor, body = {}) {
  const result = await mutateReview(
    reviewId,
    actor,
    async (r, session) => {
      if (r.status === 'approved') return { alreadyDone: true };
      if (!['awaiting_review', 'under_inspection'].includes(r.status)) throw fail('Only a review that is still open can be approved', 409);
      applyInspection(r, body);
      r.status = 'approved';
      r.decisionNote = String(body.note || '').trim();
      r.reviewerId = mongoose.isValidObjectId(actor?.id) ? actor.id : null;
      r.reviewerEmail = actor?.name || '';
      r.decidedAt = new Date();
      if (r.amountPaise > 0) {
        await applyMovement(session, {
          sellerId: r.sellerId,
          type: 'product_credit_released',
          amountPaise: r.amountPaise,
          idempotencyKey: `review-release:${r._id}`,
          refs: { artworkId: r.artworkId, taskId: r.taskId, reviewId: r._id },
          remarks: r.decisionNote || 'Approved at physical inspection',
          actorType: 'admin',
          actorId: String(actor?.id || ''),
        });
      }
      await Artwork.updateOne(
        { _id: r.artworkId },
        { $set: { 'acquisition.status': 'approved', 'acquisition.updatedAt': new Date() } },
        { session }
      );
    },
    'approve'
  );
  if (!result.alreadyDone) {
    const artwork = await Artwork.findById(result.review.artworkId).select('title').lean();
    await SellerNotification.notify(result.review.sellerId, {
      kind: 'review',
      title: 'Artwork approved',
      body: `"${artwork?.title || 'Your artwork'}" passed inspection. ${rupees(result.review.amountPaise)} is now available to withdraw.`,
    });
  }
  return result.review;
}

async function rejectReview(reviewId, actor, body = {}) {
  const reason = String(body.reason || '').trim();
  if (reason.length < 5) throw fail('Give the seller a clear rejection reason');
  const nextStep = body.nextStep || 'return_to_seller';
  if (!['return_to_seller', 'resubmission_allowed', 'under_dispute'].includes(nextStep)) throw fail('Unknown next step');

  const result = await mutateReview(
    reviewId,
    actor,
    async (r, session) => {
      if (r.status === 'rejected') return { alreadyDone: true };
      if (!['awaiting_review', 'under_inspection'].includes(r.status)) throw fail('Only a review that is still open can be rejected', 409);
      applyInspection(r, body);
      r.status = 'rejected';
      r.rejectionReason = reason;
      r.nextStep = nextStep;
      r.reviewerId = mongoose.isValidObjectId(actor?.id) ? actor.id : null;
      r.reviewerEmail = actor?.name || '';
      r.decidedAt = new Date();
      if (r.amountPaise > 0) {
        await applyMovement(session, {
          sellerId: r.sellerId,
          type: 'product_credit_reversed',
          amountPaise: r.amountPaise,
          idempotencyKey: `review-reverse:${r._id}`,
          refs: { artworkId: r.artworkId, taskId: r.taskId, reviewId: r._id },
          remarks: `Rejected at inspection: ${reason}`,
          actorType: 'admin',
          actorId: String(actor?.id || ''),
        });
      }
      // Take it off the storefront unless a buyer has already got it.
      const artwork = await Artwork.findById(r.artworkId).session(session);
      if (artwork) {
        artwork.acquisition.status = 'rejected';
        artwork.acquisition.updatedAt = new Date();
        if (artwork.status === 'active') {
          artwork.status = 'rejected';
          artwork.reviewerNotes = `Rejected at physical inspection: ${reason}`;
        }
        await artwork.save({ session });
      }
      return { reason };
    },
    'reject'
  );
  if (!result.alreadyDone) {
    const artwork = await Artwork.findById(result.review.artworkId).select('title').lean();
    const next = {
      return_to_seller: 'It will be returned to you.',
      resubmission_allowed: 'You may resubmit it after addressing the issue.',
      under_dispute: 'Our team will contact you about it.',
    }[nextStep];
    await SellerNotification.notify(result.review.sellerId, {
      kind: 'review',
      title: 'Artwork rejected at inspection',
      body: `"${artwork?.title || 'Your artwork'}" did not pass: ${reason}. The held amount was reversed. ${next}`,
    });
  }
  return result.review;
}

module.exports = {
  ELIGIBLE_ARTWORK_STATUSES,
  createTask,
  assignTask,
  cancelTask,
  acceptTask,
  markArrived,
  addPickupProof,
  confirmPickup,
  markDelivered,
  saveInspection,
  approveReview,
  rejectReview,
};
