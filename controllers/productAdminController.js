const mongoose = require('mongoose');
const Artwork = require('../models/Artwork');
const DeliveryTask = require('../models/DeliveryTask');
const ProductPhysicalReview = require('../models/ProductPhysicalReview');
const AuditLog = require('../models/AuditLog');
const { inrToUsd } = require('../utils/currency');
const { getRateInfo, getStoreSettings } = require('../utils/storeSettings');
const { kycSummary } = require('../utils/aadhaar');
const { withTransaction } = require('../utils/walletService');
const { lockCredit } = require('../utils/sellerCredit');
const SellerNotification = require('../models/SellerNotification');
const PayoutAppeal = require('../models/PayoutAppeal');

/**
 * Admin → Products. Every artwork a reviewer has finished with lands here; the
 * admin buys it, sets Kalivo's selling price and publishes it to the buyer
 * storefront in one click. Mounted at /api/admin/products.
 *
 * Stages (derived):
 *   in_review   still between seller and reviewer
 *   ready       reviewer done, seller agreed (status active), not bought yet
 *   purchased   bought, not on the storefront
 *   live        on the storefront (active or on hold for a buyer)
 *   sold        sold to a buyer
 *   rejected    rejected in review
 */

const REVIEW_STATUSES = ['pending_review', 'under_review', 'awaiting_seller_response', 'counter_offer_under_review'];
const STAGES = ['in_review', 'ready', 'purchased', 'live', 'sold', 'rejected'];

function stageFilter(stage) {
  switch (stage) {
    case 'in_review':
      return { status: { $in: REVIEW_STATUSES } };
    case 'ready':
      return { status: 'active', 'storefront.published': { $ne: true }, 'storefront.purchased': { $ne: true }, 'acquisition.status': { $ne: 'approved' } };
    case 'purchased':
      return {
        status: 'active',
        'storefront.published': { $ne: true },
        $or: [{ 'storefront.purchased': true }, { 'acquisition.status': 'approved' }],
      };
    case 'live':
      return { status: { $in: ['active', 'reserved'] }, 'storefront.published': true };
    case 'sold':
      return { status: 'sold' };
    case 'rejected':
      return { status: 'rejected' };
    default:
      return {};
  }
}

function stageOf(a) {
  if (REVIEW_STATUSES.includes(a.status)) return 'in_review';
  if (a.status === 'rejected') return 'rejected';
  if (a.status === 'sold') return 'sold';
  if (a.storefront?.published) return 'live';
  if (a.storefront?.purchased || a.acquisition?.status === 'approved') return 'purchased';
  return 'ready';
}

function purchased(a) {
  return Boolean(a.storefront?.purchased || a.acquisition?.status === 'approved');
}

function summary(a, rate) {
  const sellingInr = Number(a.storefront?.priceInr) || 0;
  return {
    id: String(a._id),
    title: a.title,
    artistName: a.artistName,
    category: a.category,
    medium: a.medium,
    dimensions: a.dimensions,
    year: a.year,
    imageUrl: a.imageUrl,
    status: a.status,
    stage: stageOf(a),
    sellerPriceInr: Number(a.price) || 0,
    sellingPriceInr: sellingInr,
    sellingPriceUsd: sellingInr && rate ? inrToUsd(sellingInr, rate) : null,
    purchased: purchased(a),
    published: Boolean(a.storefront?.published),
    acquisitionStatus: a.acquisition?.status || 'none',
    seller: a.sellerId && typeof a.sellerId === 'object' ? { id: String(a.sellerId._id), name: a.sellerId.name, city: a.sellerId.city, state: a.sellerId.state } : null,
    reviewer: a.reviewerId && typeof a.reviewerId === 'object' ? { id: String(a.reviewerId._id), name: a.reviewerId.name } : null,
    updatedAt: a.updatedAt,
    createdAt: a.createdAt,
  };
}

function actor(req) {
  return { id: String(req.admin._id), name: req.admin.email || req.admin.name || 'admin' };
}

async function audit(req, artwork, action, reason = '', meta = null) {
  const who = actor(req);
  await AuditLog.create({
    entityType: 'Artwork',
    entityId: String(artwork._id),
    action,
    actorType: 'admin',
    actorId: who.id,
    actorName: who.name,
    reason,
    meta,
  }).catch((error) => console.error('[products] audit failed:', error.message));
}

function fail(res, status, message) {
  return res.status(status).json({ success: false, message });
}

/** GET /summary — count per stage. */
exports.getSummary = async (req, res) => {
  try {
    const counts = await Promise.all(STAGES.map((s) => Artwork.countDocuments(stageFilter(s))));
    res.json({ success: true, data: Object.fromEntries(STAGES.map((s, i) => [s, counts[i]])) });
  } catch (error) {
    console.error('[products-summary]', error);
    fail(res, 500, 'Could not load products');
  }
};

/** GET /?stage=&search=&page=&limit= */
exports.listProducts = async (req, res) => {
  try {
    const stage = STAGES.includes(req.query.stage) ? req.query.stage : '';
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(60, Math.max(1, parseInt(req.query.limit, 10) || 24));
    const filter = { ...stageFilter(stage) };
    const q = String(req.query.search || '').trim();
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const searchOr = [{ title: rx }, { artistName: rx }, { category: rx }, { medium: rx }];
      filter.$and = [...(filter.$or ? [{ $or: filter.$or }] : []), { $or: searchOr }];
      delete filter.$or;
    }
    const [rows, total, rateInfo] = await Promise.all([
      Artwork.find(filter)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .select('title artistName category medium dimensions year imageUrl status price storefront acquisition sellerId reviewerId updatedAt createdAt')
        .populate('sellerId', 'name city state')
        .populate('reviewerId', 'name')
        .lean(),
      Artwork.countDocuments(filter),
      getRateInfo(),
    ]);
    const rate = rateInfo.rate;
    res.json({
      success: true,
      data: rows.map((a) => summary(a, rate)),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      rate,
      rateInfo,
    });
  } catch (error) {
    console.error('[products-list]', error);
    fail(res, 500, 'Could not load products');
  }
};

/** GET /:id — everything about one artwork, including the seller ↔ reviewer conversation. */
exports.getProduct = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Product not found');
    const a = await Artwork.findById(req.params.id)
      .populate('sellerId', 'name email phone city state avatar createdAt documents kycStatus')
      .populate('reviewerId', 'name email mobileNumber city state')
      .lean();
    if (!a) return fail(res, 404, 'Product not found');

    const [rateInfo, task, physical, history, appeal] = await Promise.all([
      getRateInfo(),
      DeliveryTask.findOne({ artworkId: a._id }).sort({ createdAt: -1 }).select('taskNumber status pickedUpAt deliveredAt').lean(),
      ProductPhysicalReview.findOne({ artworkId: a._id }).sort({ createdAt: -1 }).select('status decidedAt rejectionReason amountPaise').lean(),
      AuditLog.find({ entityType: 'Artwork', entityId: String(a._id) }).sort({ createdAt: -1 }).limit(30).lean(),
      PayoutAppeal.findOne({ artworkId: a._id }).select('appealNumber status createdAt decidedAt adminRemarks').lean(),
    ]);

    const rate = rateInfo.rate;
    const seller = a.sellerId && typeof a.sellerId === 'object' ? a.sellerId : null;
    const kyc = seller ? kycSummary(seller) : null;

    res.json({
      success: true,
      data: {
        ...summary(a, rate),
        description: a.description,
        condition: a.condition,
        provenance: a.provenance,
        certificateNumber: a.certificateNumber,
        certificateUrl: a.certificateUrl,
        additionalImages: a.additionalImages || [],
        videoUrl: a.videoUrl,
        videos: a.videos || [],
        location: a.location,
        notes: a.notes,
        pricing: {
          sellerAskingInr: a.negotiation?.find((n) => n.action === 'listed')?.amount ?? null,
          agreedInr: Number(a.price) || 0,
          estimatedValueInr: a.estimatedValue || 0,
          minPriceInr: a.minPrice || 0,
          maxPriceInr: a.maxPrice || 0,
          reasoning: a.priceReasoning || '',
          currentOfferInr: a.currentOffer || 0,
          counterOfferCount: a.counterOfferCount || 0,
          usdToInrRate: rate,
          rateMode: rateInfo.mode,
          rateSource: rateInfo.source,
          rateUpdatedAt: rateInfo.updatedAt,
        },
        reviewerNotes: a.reviewerNotes || '',
        // Upload wizard as the seller sent it (steps 4–5 values are later overwritten by review).
        sellerSubmission: {
          askingPriceInr: a.sellerSubmission?.askingPriceInr ?? null,
          estimatedValueInr: a.sellerSubmission?.estimatedValueInr ?? null,
          minPriceInr: a.sellerSubmission?.minPriceInr ?? null,
          location: a.sellerSubmission?.location ?? a.location ?? '',
          locationType: a.sellerSubmission?.locationType ?? a.locationType ?? '',
          submittedAt: a.sellerSubmission?.submittedAt ?? a.createdAt,
        },
        reviewReport: a.reviewReport || null,
        sellerCredit: a.sellerCredit?.status
          ? {
              status: a.sellerCredit.status,
              amountInr: (a.sellerCredit.amountPaise || 0) / 100,
              commissionPercent: a.sellerCredit.commissionPercent || 0,
              lockedVia: a.sellerCredit.lockedVia,
              lockedAt: a.sellerCredit.lockedAt,
              releasedAt: a.sellerCredit.releasedAt || null,
            }
          : null,
        payoutAppeal: appeal
          ? { id: String(appeal._id), appealNumber: appeal.appealNumber, status: appeal.status, createdAt: appeal.createdAt, decidedAt: appeal.decidedAt, adminRemarks: appeal.adminRemarks }
          : null,
        negotiation: a.negotiation || [],
        sellerDetail: seller
          ? {
              id: String(seller._id),
              name: seller.name,
              email: seller.email || '',
              phone: seller.phone,
              city: seller.city,
              state: seller.state,
              avatar: seller.avatar,
              memberSince: seller.createdAt,
              kycStatus: seller.kycStatus,
              aadhaarVerified: Boolean(kyc?.aadhaarVerified),
            }
          : null,
        reviewerDetail:
          a.reviewerId && typeof a.reviewerId === 'object'
            ? { id: String(a.reviewerId._id), name: a.reviewerId.name, email: a.reviewerId.email, mobile: a.reviewerId.mobileNumber, city: a.reviewerId.city, state: a.reviewerId.state }
            : null,
        acquisition: {
          status: a.acquisition?.status || 'none',
          pickup: task ? { taskNumber: task.taskNumber, status: task.status, pickedUpAt: task.pickedUpAt, deliveredAt: task.deliveredAt } : null,
          inspection: physical ? { status: physical.status, decidedAt: physical.decidedAt, rejectionReason: physical.rejectionReason } : null,
        },
        storefront: {
          published: Boolean(a.storefront?.published),
          priceInr: a.storefront?.priceInr || 0,
          purchased: purchased(a),
          purchasedVia: a.storefront?.purchasedVia || (a.acquisition?.status === 'approved' ? 'pickup' : ''),
          purchasedAt: a.storefront?.purchasedAt || null,
          publishedAt: a.storefront?.publishedAt || null,
          publishedBy: a.storefront?.publishedBy || '',
          adminNotes: a.storefront?.adminNotes || '',
        },
        history,
      },
    });
  } catch (error) {
    console.error('[products-get]', error);
    fail(res, 500, 'Could not load the product');
  }
};

async function load(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    fail(res, 404, 'Product not found');
    return null;
  }
  const a = await Artwork.findById(req.params.id);
  if (!a) fail(res, 404, 'Product not found');
  return a;
}

/** PUT /:id/pricing { priceInr, adminNotes? } — Kalivo's selling price for buyers, in rupees. */
exports.setPricing = async (req, res) => {
  try {
    const a = await load(req, res);
    if (!a) return;
    const priceInr = Math.round(Number(req.body.priceInr));
    if (!Number.isFinite(priceInr) || priceInr < 1) return fail(res, 400, 'Enter a selling price in rupees');
    if (!['active', 'reserved'].includes(a.status)) return fail(res, 409, 'Only artworks that finished review can be priced');
    if (a.status === 'reserved') return fail(res, 409, 'A buyer is checking out this artwork right now; change the price after');
    const before = a.storefront?.priceInr || 0;
    a.set('storefront.priceInr', priceInr);
    if (req.body.adminNotes !== undefined) a.set('storefront.adminNotes', String(req.body.adminNotes).slice(0, 1000));
    await a.save();
    await audit(req, a, 'storefront_price', '', { before, after: priceInr });
    res.json({ success: true, message: 'Selling price saved' });
  } catch (error) {
    console.error('[products-pricing]', error);
    fail(res, 500, 'Could not save the price');
  }
};

/**
 * POST /:id/purchase { confirmManual? }
 * Marks the artwork bought by Kalivo. An artwork approved at physical
 * inspection is already bought; otherwise the admin confirms they bought it
 * outside the pickup flow (confirmManual: true).
 */
exports.purchase = async (req, res) => {
  try {
    const a = await load(req, res);
    if (!a) return;
    if (a.status !== 'active') return fail(res, 409, 'Only artworks that finished review (seller agreed) can be purchased');
    if (purchased(a)) return fail(res, 409, 'This artwork is already purchased');
    if (a.acquisition?.status === 'approved') {
      a.set('storefront.purchasedVia', 'pickup');
    } else {
      if (req.body.confirmManual !== true) {
        return fail(res, 400, 'Confirm that Kalivo has bought this artwork from the seller (or use Delivery → pickup and inspection)');
      }
      a.set('storefront.purchasedVia', 'manual');
    }
    a.set('storefront.purchased', true);
    a.set('storefront.purchasedAt', new Date());
    await a.save();
    await audit(req, a, 'purchased', '', { via: a.storefront.purchasedVia, sellerPriceInr: a.price });
    res.json({ success: true, message: 'Marked as purchased' });
  } catch (error) {
    console.error('[products-purchase]', error);
    fail(res, 500, 'Could not mark as purchased');
  }
};

/** POST /:id/publish — one click: on the buyer storefront at the selling price. */
exports.publish = async (req, res) => {
  try {
    const a = await load(req, res);
    if (!a) return;
    if (a.status !== 'active') return fail(res, 409, 'Only artworks that finished review can be published');
    if (!purchased(a)) return fail(res, 409, 'Purchase the artwork before publishing it');
    if (!(Number(a.storefront?.priceInr) > 0)) return fail(res, 400, 'Set the selling price before publishing');
    if (a.storefront?.published) return fail(res, 409, 'Already on the storefront');

    // Publishing and crediting the seller (locked until unlocked) happen together.
    const settings = await getStoreSettings();
    const commissionPercent = Number(settings.sellerCommissionPercent) || 0;
    let credit = { amountPaise: 0, created: false };
    await withTransaction(async (session) => {
      const doc = await Artwork.findById(a._id).session(session);
      if (doc.storefront?.published) throw Object.assign(new Error('Already on the storefront'), { status: 409 });
      doc.set('storefront.published', true);
      doc.set('storefront.publishedAt', new Date());
      doc.set('storefront.publishedBy', actor(req).name);
      credit = await lockCredit(session, doc, {
        via: 'listing',
        commissionPercent,
        actorType: 'admin',
        actorId: actor(req).id,
        remarks: `Listed on the storefront: ${doc.title} (${commissionPercent}% commission)`,
      });
      await doc.save({ session });
    });
    await audit(req, a, 'published', '', { priceInr: a.storefront.priceInr, sellerCreditPaise: credit.amountPaise });
    if (credit.created && credit.amountPaise > 0) {
      await SellerNotification.notify(a.sellerId, {
        kind: 'wallet',
        title: 'Your artwork is live',
        body: `"${a.title}" is now listed. ₹${(credit.amountPaise / 100).toLocaleString('en-IN')} is credited to your wallet as locked. Tap Unlock in your wallet to request release.`,
      });
    }
    res.json({
      success: true,
      message: credit.created
        ? `Published. ₹${(credit.amountPaise / 100).toLocaleString('en-IN')} locked in the seller's wallet.`
        : 'Published to the buyer storefront',
    });
  } catch (error) {
    if (error.status) return fail(res, error.status, error.message);
    console.error('[products-publish]', error);
    fail(res, 500, 'Could not publish');
  }
};

/** POST /:id/unpublish — take it off the storefront (not while a buyer holds it). */
exports.unpublish = async (req, res) => {
  try {
    const a = await load(req, res);
    if (!a) return;
    if (!a.storefront?.published) return fail(res, 409, 'Not on the storefront');
    if (a.status !== 'active') return fail(res, 409, 'A buyer is checking out or has bought this artwork; it cannot be unpublished now');
    a.set('storefront.published', false);
    a.set('storefront.unpublishedAt', new Date());
    await a.save();
    await audit(req, a, 'unpublished', String(req.body.reason || '').slice(0, 300));
    res.json({ success: true, message: 'Removed from the buyer storefront' });
  } catch (error) {
    console.error('[products-unpublish]', error);
    fail(res, 500, 'Could not unpublish');
  }
};
