const mongoose = require('mongoose');
const Artwork = require('../models/Artwork');
const Seller = require('../models/Seller');
const DeliveryTask = require('../models/DeliveryTask');
const ProductPhysicalReview = require('../models/ProductPhysicalReview');
const AuditLog = require('../models/AuditLog');
const pickup = require('../utils/pickupService');
const { sendError, adminActor, paging, rupees } = require('./opsShared');

/** Admin → Product Verification. Mounted at /api/admin/product-verification. */

function serializeReview(review, artwork, seller, task) {
  return {
    id: String(review._id),
    status: review.status,
    attempt: review.attempt,
    artworkId: String(review.artworkId),
    sellerId: String(review.sellerId),
    taskId: String(review.taskId),
    amount: rupees(review.amountPaise),
    amountPaise: review.amountPaise,
    commissionPercent: review.commissionPercent,
    checklist: review.checklist,
    conditionGrade: review.conditionGrade,
    inspectionNotes: review.inspectionNotes,
    decisionNote: review.decisionNote,
    rejectionReason: review.rejectionReason,
    nextStep: review.nextStep,
    reviewerEmail: review.reviewerEmail,
    decidedAt: review.decidedAt,
    createdAt: review.createdAt,
    artwork: artwork
      ? {
          title: artwork.title,
          artistName: artwork.artistName,
          imageUrl: artwork.imageUrl,
          additionalImages: artwork.additionalImages || [],
          category: artwork.category,
          medium: artwork.medium,
          dimensions: artwork.dimensions,
          year: artwork.year,
          condition: artwork.condition,
          certificateNumber: artwork.certificateNumber,
          certificateUrl: artwork.certificateUrl,
          declaredPriceInr: artwork.price,
          estimatedValue: artwork.estimatedValue,
          listingStatus: artwork.status,
        }
      : null,
    seller: seller ? { name: seller.name, phone: seller.phone, email: seller.email, city: seller.city, state: seller.state } : null,
    task: task
      ? {
          taskNumber: task.taskNumber,
          pickedUpAt: task.pickedUpAt,
          deliveredAt: task.deliveredAt,
          pickupProof: task.pickupProof || [],
          pickupAddress: task.pickupAddress,
        }
      : null,
  };
}

async function hydrate(reviews) {
  const [artworks, sellers, tasks] = await Promise.all([
    Artwork.find({ _id: { $in: reviews.map((r) => r.artworkId) } }).lean(),
    Seller.find({ _id: { $in: reviews.map((r) => r.sellerId) } }).select('name phone email city state').lean(),
    DeliveryTask.find({ _id: { $in: reviews.map((r) => r.taskId) } }).select('taskNumber pickedUpAt deliveredAt pickupProof pickupAddress').lean(),
  ]);
  const a = Object.fromEntries(artworks.map((x) => [String(x._id), x]));
  const s = Object.fromEntries(sellers.map((x) => [String(x._id), x]));
  const t = Object.fromEntries(tasks.map((x) => [String(x._id), x]));
  return reviews.map((r) => serializeReview(r, a[String(r.artworkId)], s[String(r.sellerId)], t[String(r.taskId)]));
}

exports.getSummary = async (req, res) => {
  try {
    const rows = await ProductPhysicalReview.aggregate([
      { $group: { _id: '$status', n: { $sum: 1 }, paise: { $sum: '$amountPaise' } } },
    ]);
    const by = Object.fromEntries(rows.map((r) => [r._id, r]));
    const inTransit = await DeliveryTask.countDocuments({ status: 'picked_up' });
    res.json({
      success: true,
      data: {
        awaitingReview: by.awaiting_review?.n || 0,
        underInspection: by.under_inspection?.n || 0,
        approved: by.approved?.n || 0,
        rejected: by.rejected?.n || 0,
        inTransit,
        lockedAmount: rupees((by.awaiting_review?.paise || 0) + (by.under_inspection?.paise || 0)),
      },
    });
  } catch (error) {
    sendError(res, error, 'verification-summary');
  }
};

exports.listReviews = async (req, res) => {
  try {
    const { page, limit, skip } = paging(req.query);
    const filter = {};
    if (req.query.status === 'open') filter.status = { $in: ['awaiting_review', 'under_inspection'] };
    else if (ProductPhysicalReview.STATUSES.includes(req.query.status)) filter.status = req.query.status;
    const q = String(req.query.search || '').trim();
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const [artIds, sellerIds] = await Promise.all([
        Artwork.find({ $or: [{ title: rx }, { artistName: rx }] }).distinct('_id'),
        Seller.find({ $or: [{ name: rx }, { phone: rx }] }).distinct('_id'),
      ]);
      filter.$or = [{ artworkId: { $in: artIds } }, { sellerId: { $in: sellerIds } }];
    }
    const [rows, total] = await Promise.all([
      ProductPhysicalReview.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      ProductPhysicalReview.countDocuments(filter),
    ]);
    res.json({ success: true, data: await hydrate(rows), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    sendError(res, error, 'verification-list');
  }
};

exports.getReview = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Review not found' });
    const review = await ProductPhysicalReview.findById(req.params.id).lean();
    if (!review) return res.status(404).json({ success: false, message: 'Review not found' });
    const [[data], previous, audit] = await Promise.all([
      hydrate([review]),
      ProductPhysicalReview.find({ artworkId: review.artworkId, _id: { $ne: review._id } })
        .sort({ createdAt: -1 })
        .select('status attempt rejectionReason nextStep decidedAt createdAt')
        .lean(),
      AuditLog.find({ entityType: 'ProductPhysicalReview', entityId: String(review._id) }).sort({ createdAt: 1 }).lean(),
    ]);
    const task = await DeliveryTask.findById(review.taskId).select('history').lean();
    res.json({ success: true, data: { ...data, previousAttempts: previous, audit, taskHistory: task?.history || [] } });
  } catch (error) {
    sendError(res, error, 'verification-get');
  }
};

async function respond(res, review, message) {
  const [data] = await hydrate([review.toObject ? review.toObject() : review]);
  res.json({ success: true, message, data });
}

exports.saveInspection = async (req, res) => {
  try {
    const review = await pickup.saveInspection(req.params.id, adminActor(req), req.body || {});
    await respond(res, review, 'Inspection saved');
  } catch (error) {
    sendError(res, error, 'verification-inspect');
  }
};

exports.approve = async (req, res) => {
  try {
    const review = await pickup.approveReview(req.params.id, adminActor(req), req.body || {});
    await respond(res, review, 'Approved. The seller credit is now available to withdraw.');
  } catch (error) {
    sendError(res, error, 'verification-approve');
  }
};

exports.reject = async (req, res) => {
  try {
    const review = await pickup.rejectReview(req.params.id, adminActor(req), req.body || {});
    await respond(res, review, 'Rejected. The held seller credit was reversed.');
  } catch (error) {
    sendError(res, error, 'verification-reject');
  }
};
