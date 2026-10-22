const Artwork = require('../models/Artwork');
const Seller = require('../models/Seller');
const Reviewer = require('../models/Reviewer');
const Buyer = require('../models/Buyer');
const Order = require('../models/Order');
const ArtworkOffer = require('../models/ArtworkOffer');
const ArtworkView = require('../models/ArtworkView');
const AuditLog = require('../models/AuditLog');
const DeliveryTask = require('../models/DeliveryTask');
const ProductPhysicalReview = require('../models/ProductPhysicalReview');
const WithdrawalRequest = require('../models/WithdrawalRequest');
const PayoutAppeal = require('../models/PayoutAppeal');
const SellerWallet = require('../models/SellerWallet');
const { getRateInfo } = require('../utils/storeSettings');
const { inrToUsd } = require('../utils/currency');
const detailing = require('../utils/productDetailing');

/**
 * Read-only figures for the admin Dashboard, Operations, Analytics, Audit Logs,
 * Artwork Offers (counter offers), Negotiations and Exhibitions (live products).
 * Every number comes from the database; nothing here changes data.
 */

const REVIEW = ['pending_review', 'under_review', 'awaiting_seller_response', 'counter_offer_under_review'];
const PAID_ORDER = ['confirmed', 'processing', 'packed', 'shipped', 'delivered', 'completed'];
const OPEN_WITHDRAWAL = ['pending', 'under_review', 'approved', 'processing'];
const OPEN_TASK = ['pending_assignment', 'assigned', 'accepted', 'arrived', 'picked_up'];

const rupees = (paise) => Math.round(Number(paise) || 0) / 100;
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sellerName = (s) => (s && typeof s === 'object' ? { id: String(s._id), name: s.name || 'Seller', phone: s.phone || '', city: s.city || '', state: s.state || '' } : null);
const reviewerName = (r) => (r && typeof r === 'object' ? { id: String(r._id), name: r.name || 'Reviewer' } : null);

function fail(res, error, where) {
  console.error(`[insights-${where}]`, error);
  res.status(500).json({ success: false, message: 'Could not load this data' });
}

function paging(q, max = 100) {
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 25, 1), max);
  const page = Math.max(parseInt(q.page, 10) || 1, 1);
  return { limit, page, skip: (page - 1) * limit };
}

/** First day of the month, `back` months ago (UTC). */
function monthStart(back = 0) {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1));
}

function monthKeys(months) {
  const keys = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = monthStart(i);
    keys.push({ key: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`, label: d.toLocaleString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }) });
  }
  return keys;
}

/** { 'YYYY-MM': value } from a collection, counting (or summing `sumField`) by `dateField`. */
async function perMonth(Model, dateField, since, match = {}, sumField = null) {
  const rows = await Model.aggregate([
    { $match: { ...match, [dateField]: { $gte: since } } },
    {
      $group: {
        _id: { $dateToString: { format: '%Y-%m', date: `$${dateField}` } },
        v: sumField ? { $sum: `$${sumField}` } : { $sum: 1 },
      },
    },
  ]);
  return Object.fromEntries(rows.map((r) => [r._id, r.v]));
}

function countBy(rows) {
  return Object.fromEntries(rows.map((r) => [r._id ?? 'none', r.n]));
}

function stageOf(a) {
  if (REVIEW.includes(a.status)) return 'in_review';
  if (a.status === 'rejected') return 'rejected';
  if (a.status === 'sold') return 'sold';
  if (a.status === 'reserved') return 'reserved';
  if (a.storefront?.published) return 'live';
  if (a.storefront?.purchased || a.acquisition?.status === 'approved') return 'purchased';
  return 'ready';
}

/* ───────────────────────────── Dashboard ───────────────────────────── */

exports.dashboard = async (req, res) => {
  try {
    const thisMonth = monthStart(0);
    const sixMonths = monthStart(5);
    const [
      sellers,
      sellersNew,
      kycPending,
      reviewers,
      reviewersActive,
      buyers,
      artworkStatus,
      live,
      readyToBuy,
      purchasedNotLive,
      orders,
      openWithdrawals,
      appealsPending,
      buyerOffersOpen,
      wallets,
      recentArtworks,
      recentActivity,
      sellerTrend,
      artworkTrend,
      revenueTrend,
      rateInfo,
    ] = await Promise.all([
      Seller.countDocuments(),
      Seller.countDocuments({ createdAt: { $gte: thisMonth } }),
      Seller.countDocuments({ kycStatus: { $in: ['pending', 'action_required'] } }),
      Reviewer.countDocuments(),
      Reviewer.countDocuments({ status: 'active' }),
      Buyer.countDocuments(),
      Artwork.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
      Artwork.countDocuments({ 'storefront.published': true, status: { $in: ['active', 'reserved'] } }),
      Artwork.countDocuments({ status: 'active', 'storefront.purchased': { $ne: true }, 'acquisition.status': { $ne: 'approved' } }),
      Artwork.countDocuments({
        status: 'active',
        'storefront.published': { $ne: true },
        $or: [{ 'storefront.purchased': true }, { 'acquisition.status': 'approved' }],
      }),
      Order.aggregate([{ $match: { status: { $in: PAID_ORDER } } }, { $group: { _id: null, n: { $sum: 1 }, usd: { $sum: '$amounts.totalUsd' } } }]),
      WithdrawalRequest.aggregate([{ $match: { status: { $in: OPEN_WITHDRAWAL } } }, { $group: { _id: null, n: { $sum: 1 }, paise: { $sum: '$amountPaise' } } }]),
      PayoutAppeal.countDocuments({ status: 'pending' }),
      ArtworkOffer.countDocuments({ status: { $in: ['pending', 'countered'] } }),
      SellerWallet.aggregate([
        { $group: { _id: null, locked: { $sum: '$lockedPaise' }, available: { $sum: '$availablePaise' }, reserved: { $sum: '$reservedPaise' }, withdrawn: { $sum: '$withdrawnPaise' } } },
      ]),
      Artwork.find().sort({ createdAt: -1 }).limit(6).select('title imageUrl status price createdAt storefront acquisition sellerId').populate('sellerId', 'name').lean(),
      AuditLog.find().sort({ createdAt: -1 }).limit(8).lean(),
      perMonth(Seller, 'createdAt', sixMonths),
      perMonth(Artwork, 'createdAt', sixMonths),
      perMonth(Order, 'createdAt', sixMonths, { status: { $in: PAID_ORDER } }, 'amounts.totalUsd'),
      getRateInfo(),
    ]);

    const status = countBy(artworkStatus);
    const inReview = REVIEW.reduce((n, s) => n + (status[s] || 0), 0);
    const w = wallets[0] || {};
    const months = monthKeys(6);

    res.json({
      success: true,
      data: {
        stats: {
          sellers,
          sellersNewThisMonth: sellersNew,
          kycPending,
          reviewers,
          reviewersActive,
          buyers,
          artworksTotal: Object.values(status).reduce((a, b) => a + b, 0),
          inReview,
          readyToBuy,
          purchasedNotLive,
          live,
          sold: status.sold || 0,
          rejected: status.rejected || 0,
          ordersPaid: orders[0]?.n || 0,
          revenueUsd: Math.round((orders[0]?.usd || 0) * 100) / 100,
          openWithdrawals: openWithdrawals[0]?.n || 0,
          openWithdrawalsInr: rupees(openWithdrawals[0]?.paise),
          appealsPending,
          buyerOffersOpen,
          wallet: { locked: rupees(w.locked), available: rupees(w.available), reserved: rupees(w.reserved), withdrawn: rupees(w.withdrawn) },
        },
        rate: rateInfo.rate,
        trend: months.map((m) => ({ month: m.label, sellers: sellerTrend[m.key] || 0, artworks: artworkTrend[m.key] || 0, revenueUsd: Math.round((revenueTrend[m.key] || 0) * 100) / 100 })),
        pipeline: [
          { stage: 'In review', count: inReview },
          { stage: 'Ready to buy', count: readyToBuy },
          { stage: 'Purchased', count: purchasedNotLive },
          { stage: 'Live', count: live },
          { stage: 'Sold', count: status.sold || 0 },
        ],
        actions: [
          { id: 'kyc', label: 'Seller KYC to verify', count: kycPending, tab: 'seller-verification' },
          { id: 'review', label: 'Artworks in seller ↔ reviewer review', count: inReview, tab: 'reviews-dashboard' },
          { id: 'buy', label: 'Reviewed artworks to purchase', count: readyToBuy, tab: 'products' },
          { id: 'publish', label: 'Purchased, waiting for detailing & publish', count: purchasedNotLive, tab: 'products' },
          { id: 'appeals', label: 'Unlock appeals to decide', count: appealsPending, tab: 'payments-dashboard' },
          { id: 'withdrawals', label: 'Withdrawal requests to pay', count: openWithdrawals[0]?.n || 0, tab: 'withdrawal-requests' },
          { id: 'offers', label: 'Buyer offers waiting', count: buyerOffersOpen, tab: 'buyer-offer-queue' },
        ],
        recentArtworks: recentArtworks.map((a) => ({
          id: String(a._id),
          title: a.title,
          imageUrl: a.imageUrl,
          status: a.status,
          stage: stageOf(a),
          priceInr: Number(a.price) || 0,
          seller: a.sellerId?.name || '',
          createdAt: a.createdAt,
        })),
        recentActivity: recentActivity.map(serializeLog),
      },
    });
  } catch (error) {
    fail(res, error, 'dashboard');
  }
};

/* ───────────────────────────── Operations ───────────────────────────── */

exports.operations = async (req, res) => {
  try {
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 3600 * 1000);
    const [artworks, tasksByStatus, openTasks, inspections, unassigned, stuck, warehouse, withdrawals] = await Promise.all([
      Artwork.find().select('status storefront acquisition').lean(),
      DeliveryTask.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
      DeliveryTask.find({ status: { $in: OPEN_TASK } })
        .sort({ updatedAt: -1 })
        .limit(10)
        .populate('artworkId', 'title imageUrl')
        .populate('sellerId', 'name city')
        .lean(),
      ProductPhysicalReview.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
      Artwork.find({ status: 'pending_review', $or: [{ reviewerId: null }, { reviewerId: { $exists: false } }] })
        .sort({ createdAt: 1 })
        .limit(10)
        .select('title imageUrl createdAt price sellerId')
        .populate('sellerId', 'name city')
        .lean(),
      Artwork.find({ status: { $in: REVIEW }, updatedAt: { $lt: threeDaysAgo } })
        .sort({ updatedAt: 1 })
        .limit(10)
        .select('title imageUrl status updatedAt reviewerId sellerId')
        .populate('reviewerId', 'name')
        .populate('sellerId', 'name')
        .lean(),
      Artwork.find({
        status: 'active',
        'storefront.published': { $ne: true },
        $or: [{ 'storefront.purchased': true }, { 'acquisition.status': 'approved' }],
      })
        .sort({ updatedAt: -1 })
        .limit(12)
        .select('title imageUrl detailing storefront updatedAt')
        .lean(),
      WithdrawalRequest.aggregate([{ $group: { _id: '$status', n: { $sum: 1 }, paise: { $sum: '$amountPaise' } } }]),
    ]);

    const stages = {};
    for (const a of artworks) stages[stageOf(a)] = (stages[stageOf(a)] || 0) + 1;

    res.json({
      success: true,
      data: {
        stages: ['in_review', 'ready', 'purchased', 'live', 'reserved', 'sold', 'rejected'].map((s) => ({ stage: s, count: stages[s] || 0 })),
        delivery: { byStatus: countBy(tasksByStatus), open: openTasks.map((t) => ({
          id: String(t._id),
          taskNumber: t.taskNumber,
          status: t.status,
          artwork: t.artworkId ? { title: t.artworkId.title, imageUrl: t.artworkId.imageUrl } : null,
          seller: t.sellerId ? { name: t.sellerId.name, city: t.sellerId.city } : null,
          updatedAt: t.updatedAt,
        })) },
        inspections: countBy(inspections),
        unassigned: unassigned.map((a) => ({ id: String(a._id), title: a.title, imageUrl: a.imageUrl, createdAt: a.createdAt, priceInr: a.price, seller: a.sellerId?.name || '', city: a.sellerId?.city || '' })),
        stuck: stuck.map((a) => ({ id: String(a._id), title: a.title, imageUrl: a.imageUrl, status: a.status, updatedAt: a.updatedAt, reviewer: a.reviewerId?.name || '', seller: a.sellerId?.name || '' })),
        warehouse: warehouse.map((a) => {
          const gaps = detailing.missing(a.detailing);
          return { id: String(a._id), title: a.title, imageUrl: a.imageUrl, detailingComplete: !gaps.length, missing: gaps.length, priced: Number(a.storefront?.priceInr) > 0, updatedAt: a.updatedAt };
        }),
        withdrawals: Object.fromEntries(withdrawals.map((r) => [r._id, { count: r.n, amountInr: rupees(r.paise) }])),
      },
    });
  } catch (error) {
    fail(res, error, 'operations');
  }
};

/* ───────────────────────────── Analytics ───────────────────────────── */

exports.analytics = async (req, res) => {
  try {
    const months = [3, 6, 12, 24].includes(Number(req.query.months)) ? Number(req.query.months) : 6;
    const since = monthStart(months - 1);
    const keys = monthKeys(months);

    const [
      sellers,
      reviewers,
      buyers,
      submitted,
      published,
      orders,
      revenue,
      payouts,
      categories,
      mediums,
      states,
      topArtists,
      reviewerBoard,
      orderStatus,
      offerStatus,
      views,
      pricing,
      funnelRaw,
      publishSpeed,
      rateInfo,
    ] = await Promise.all([
      perMonth(Seller, 'createdAt', since),
      perMonth(Reviewer, 'createdAt', since),
      perMonth(Buyer, 'createdAt', since),
      perMonth(Artwork, 'createdAt', since),
      perMonth(Artwork, 'storefront.publishedAt', since),
      perMonth(Order, 'createdAt', since, { status: { $in: PAID_ORDER } }),
      perMonth(Order, 'createdAt', since, { status: { $in: PAID_ORDER } }, 'amounts.totalUsd'),
      perMonth(WithdrawalRequest, 'paidAt', since, { status: 'paid' }, 'amountPaise'),
      Artwork.aggregate([{ $group: { _id: '$category', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 8 }]),
      Artwork.aggregate([{ $group: { _id: '$medium', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 8 }]),
      Seller.aggregate([{ $match: { state: { $nin: ['', null] } } }, { $group: { _id: '$state', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 8 }]),
      Artwork.aggregate([
        { $group: { _id: '$artistName', n: { $sum: 1 }, sold: { $sum: { $cond: [{ $eq: ['$status', 'sold'] }, 1, 0] } }, live: { $sum: { $cond: ['$storefront.published', 1, 0] } } } },
        { $sort: { n: -1 } },
        { $limit: 8 },
      ]),
      Artwork.aggregate([
        { $match: { reviewerId: { $ne: null } } },
        {
          $group: {
            _id: '$reviewerId',
            total: { $sum: 1 },
            approved: { $sum: { $cond: [{ $in: ['$status', ['active', 'reserved', 'sold']] }, 1, 0] } },
            rejected: { $sum: { $cond: [{ $eq: ['$status', 'rejected'] }, 1, 0] } },
            open: { $sum: { $cond: [{ $in: ['$status', REVIEW] }, 1, 0] } },
          },
        },
        { $sort: { total: -1 } },
        { $limit: 10 },
        { $lookup: { from: 'reviewers', localField: '_id', foreignField: '_id', as: 'r' } },
      ]),
      Order.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
      ArtworkOffer.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
      ArtworkView.aggregate([
        { $group: { _id: '$artworkId', views: { $sum: '$count' } } },
        { $sort: { views: -1 } },
        { $limit: 8 },
        { $lookup: { from: 'artworks', localField: '_id', foreignField: '_id', as: 'a' } },
      ]),
      Artwork.aggregate([
        { $match: { 'storefront.priceInr': { $gt: 0 } } },
        {
          $group: {
            _id: null,
            n: { $sum: 1 },
            agreed: { $sum: '$price' },
            selling: { $sum: '$storefront.priceInr' },
            asking: { $sum: { $ifNull: ['$sellerSubmission.askingPriceInr', '$price'] } },
          },
        },
      ]),
      Artwork.aggregate([
        {
          $group: {
            _id: null,
            submitted: { $sum: 1 },
            reviewed: { $sum: { $cond: [{ $in: ['$status', ['pending_review']] }, 0, 1] } },
            agreed: { $sum: { $cond: [{ $in: ['$status', ['active', 'reserved', 'sold']] }, 1, 0] } },
            purchased: { $sum: { $cond: [{ $or: [{ $eq: ['$storefront.purchased', true] }, { $eq: ['$acquisition.status', 'approved'] }] }, 1, 0] } },
            live: { $sum: { $cond: [{ $eq: ['$storefront.published', true] }, 1, 0] } },
            sold: { $sum: { $cond: [{ $eq: ['$status', 'sold'] }, 1, 0] } },
          },
        },
      ]),
      Artwork.aggregate([
        { $match: { 'storefront.publishedAt': { $ne: null }, createdAt: { $ne: null } } },
        { $project: { days: { $divide: [{ $subtract: ['$storefront.publishedAt', '$createdAt'] }, 86400000] } } },
        { $group: { _id: null, avg: { $avg: '$days' }, n: { $sum: 1 } } },
      ]),
      getRateInfo(),
    ]);

    const p = pricing[0] || {};
    const f = funnelRaw[0] || {};
    const rate = rateInfo.rate;
    res.json({
      success: true,
      data: {
        months,
        rate,
        series: keys.map((m) => ({
          month: m.label,
          sellers: sellers[m.key] || 0,
          reviewers: reviewers[m.key] || 0,
          buyers: buyers[m.key] || 0,
          submitted: submitted[m.key] || 0,
          published: published[m.key] || 0,
          orders: orders[m.key] || 0,
          revenueUsd: Math.round((revenue[m.key] || 0) * 100) / 100,
          payoutsInr: rupees(payouts[m.key]),
        })),
        totals: {
          sellers: Object.values(sellers).reduce((a, b) => a + b, 0),
          buyers: Object.values(buyers).reduce((a, b) => a + b, 0),
          submitted: Object.values(submitted).reduce((a, b) => a + b, 0),
          published: Object.values(published).reduce((a, b) => a + b, 0),
          orders: Object.values(orders).reduce((a, b) => a + b, 0),
          revenueUsd: Math.round(Object.values(revenue).reduce((a, b) => a + b, 0) * 100) / 100,
          payoutsInr: rupees(Object.values(payouts).reduce((a, b) => a + b, 0)),
        },
        funnel: [
          { step: 'Submitted', count: f.submitted || 0 },
          { step: 'Reviewed', count: f.reviewed || 0 },
          { step: 'Price agreed', count: f.agreed || 0 },
          { step: 'Purchased', count: f.purchased || 0 },
          { step: 'Live', count: f.live || 0 },
          { step: 'Sold', count: f.sold || 0 },
        ],
        pricing: {
          priced: p.n || 0,
          avgAskingInr: p.n ? Math.round(p.asking / p.n) : 0,
          avgAgreedInr: p.n ? Math.round(p.agreed / p.n) : 0,
          avgSellingInr: p.n ? Math.round(p.selling / p.n) : 0,
          avgSellingUsd: p.n && rate ? inrToUsd(Math.round(p.selling / p.n), rate) : null,
          marginInr: Math.round((p.selling || 0) - (p.agreed || 0)),
          marginPercent: p.agreed ? Math.round((((p.selling || 0) - p.agreed) / p.agreed) * 1000) / 10 : 0,
        },
        avgDaysToPublish: publishSpeed[0]?.avg ? Math.round(publishSpeed[0].avg * 10) / 10 : null,
        categories: categories.filter((r) => r._id).map((r) => ({ name: r._id, value: r.n })),
        mediums: mediums.filter((r) => r._id).map((r) => ({ name: r._id, value: r.n })),
        sellerStates: states.map((r) => ({ name: r._id, value: r.n })),
        topArtists: topArtists.filter((r) => r._id).map((r) => ({ name: r._id, artworks: r.n, live: r.live, sold: r.sold })),
        reviewers: reviewerBoard.map((r) => ({
          name: r.r?.[0]?.name || 'Removed reviewer',
          total: r.total,
          approved: r.approved,
          rejected: r.rejected,
          open: r.open,
          approvalRate: r.total ? Math.round((r.approved / r.total) * 100) : 0,
        })),
        orderStatus: countBy(orderStatus),
        buyerOffers: countBy(offerStatus),
        mostViewed: views.filter((v) => v.a?.[0]).map((v) => ({ id: String(v._id), title: v.a[0].title, imageUrl: v.a[0].imageUrl, views: v.views })),
      },
    });
  } catch (error) {
    fail(res, error, 'analytics');
  }
};

/* ───────────────────────────── Audit logs ───────────────────────────── */

function serializeLog(l) {
  return {
    id: String(l._id),
    entityType: l.entityType,
    entityId: l.entityId,
    action: l.action,
    fromStatus: l.fromStatus || '',
    toStatus: l.toStatus || '',
    actorType: l.actorType,
    actorName: l.actorName || l.actorType,
    reason: l.reason || '',
    meta: l.meta || null,
    createdAt: l.createdAt,
  };
}
exports.serializeLog = serializeLog;

exports.auditLogs = async (req, res) => {
  try {
    const { limit, page, skip } = paging(req.query, 100);
    const filter = {};
    if (req.query.entityType) filter.entityType = String(req.query.entityType);
    if (['admin', 'delivery', 'seller', 'system'].includes(req.query.actorType)) filter.actorType = req.query.actorType;
    const from = req.query.from ? new Date(req.query.from) : null;
    const to = req.query.to ? new Date(req.query.to) : null;
    if ((from && !isNaN(from)) || (to && !isNaN(to))) {
      filter.createdAt = {};
      if (from && !isNaN(from)) filter.createdAt.$gte = from;
      if (to && !isNaN(to)) filter.createdAt.$lte = new Date(to.getTime() + 86399999);
    }
    const q = String(req.query.search || '').trim().slice(0, 80);
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      filter.$or = [{ action: rx }, { actorName: rx }, { reason: rx }, { entityId: rx }, { toStatus: rx }];
    }
    const [total, rows, types] = await Promise.all([
      AuditLog.countDocuments(filter),
      AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AuditLog.distinct('entityType'),
    ]);
    res.json({ success: true, data: rows.map(serializeLog), entityTypes: types.sort(), pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) } });
  } catch (error) {
    fail(res, error, 'audit');
  }
};

/* ─────────────── Seller ↔ reviewer negotiations and counter offers ─────────────── */

/** The conversation, with a fallback built from older fields for artworks reviewed before history was kept. */
function threadOf(a) {
  const steps = (a.negotiation || []).map((n) => ({ by: n.by, action: n.action, amount: n.amount ?? null, note: n.note || '', at: n.at }));
  if (steps.length) return { steps, recorded: true };
  const legacy = [];
  if (a.createdAt) legacy.push({ by: 'seller', action: 'listed', amount: a.sellerSubmission?.askingPriceInr ?? null, note: 'Listed (older record)', at: a.createdAt });
  if (a.currentOffer) legacy.push({ by: 'reviewer', action: 'offer', amount: a.currentOffer, note: 'Last offer on record', at: a.updatedAt });
  if (a.counterOfferCount) legacy.push({ by: 'seller', action: 'counter', amount: null, note: `${a.counterOfferCount} counter offer(s) on record`, at: a.updatedAt });
  return { steps: legacy, recorded: false };
}

function outcomeOf(a) {
  if (['active', 'reserved', 'sold'].includes(a.status)) return 'agreed';
  if (a.status === 'rejected') return 'rejected';
  if (a.status === 'awaiting_seller_response') return 'waiting_seller';
  if (a.status === 'counter_offer_under_review') return 'waiting_reviewer';
  return 'in_review';
}

const NEGOTIATION_FIELDS = 'title imageUrl artistName status price currentOffer counterOfferCount estimatedValue negotiation sellerSubmission createdAt updatedAt sellerId reviewerId';

function searchFilter(q) {
  if (!q) return {};
  const rx = new RegExp(escapeRegex(q), 'i');
  return { $or: [{ title: rx }, { artistName: rx }] };
}

exports.negotiations = async (req, res) => {
  try {
    const { limit, page, skip } = paging(req.query, 50);
    const q = String(req.query.search || '').trim().slice(0, 80);
    const base = { $or: [{ 'negotiation.0': { $exists: true } }, { currentOffer: { $gt: 0 } }, { counterOfferCount: { $gt: 0 } }] };
    const outcome = String(req.query.outcome || '');
    const byOutcome = {
      agreed: { status: { $in: ['active', 'reserved', 'sold'] } },
      rejected: { status: 'rejected' },
      waiting_seller: { status: 'awaiting_seller_response' },
      waiting_reviewer: { status: 'counter_offer_under_review' },
      in_review: { status: { $in: ['pending_review', 'under_review'] } },
    }[outcome] || {};
    const filter = { $and: [base, searchFilter(q), byOutcome] };
    const [total, rows, all] = await Promise.all([
      Artwork.countDocuments(filter),
      Artwork.find(filter).sort({ updatedAt: -1 }).skip(skip).limit(limit).select(NEGOTIATION_FIELDS).populate('sellerId', 'name phone city state').populate('reviewerId', 'name').lean(),
      Artwork.aggregate([{ $match: base }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    ]);
    const s = countBy(all);
    res.json({
      success: true,
      summary: {
        total: Object.values(s).reduce((a, b) => a + b, 0),
        agreed: (s.active || 0) + (s.reserved || 0) + (s.sold || 0),
        rejected: s.rejected || 0,
        waitingSeller: s.awaiting_seller_response || 0,
        waitingReviewer: s.counter_offer_under_review || 0,
        inReview: (s.pending_review || 0) + (s.under_review || 0),
      },
      data: rows.map((a) => {
        const { steps, recorded } = threadOf(a);
        return {
          id: String(a._id),
          title: a.title,
          artistName: a.artistName,
          imageUrl: a.imageUrl,
          status: a.status,
          outcome: outcomeOf(a),
          askingInr: a.sellerSubmission?.askingPriceInr ?? steps.find((x) => x.action === 'listed')?.amount ?? null,
          lastOfferInr: a.currentOffer || null,
          agreedInr: ['active', 'reserved', 'sold'].includes(a.status) ? Number(a.price) || null : null,
          counterCount: Math.max(a.counterOfferCount || 0, steps.filter((x) => x.action === 'counter').length),
          seller: sellerName(a.sellerId),
          reviewer: reviewerName(a.reviewerId),
          steps,
          recorded,
          updatedAt: a.updatedAt,
        };
      }),
      pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    });
  } catch (error) {
    fail(res, error, 'negotiations');
  }
};

/** Every counter offer a seller sent to a reviewer, newest first. */
exports.counterOffers = async (req, res) => {
  try {
    const q = String(req.query.search || '').trim().slice(0, 80);
    const filter = { $and: [{ $or: [{ 'negotiation.action': 'counter' }, { counterOfferCount: { $gt: 0 } }] }, searchFilter(q)] };
    const rows = await Artwork.find(filter)
      .sort({ updatedAt: -1 })
      .limit(300)
      .select(NEGOTIATION_FIELDS)
      .populate('sellerId', 'name phone city state')
      .populate('reviewerId', 'name')
      .lean();

    const items = [];
    for (const a of rows) {
      const steps = a.negotiation || [];
      const counters = steps.map((s, i) => ({ s, i })).filter(({ s }) => s.action === 'counter');
      const base = {
        artworkId: String(a._id),
        title: a.title,
        artistName: a.artistName,
        imageUrl: a.imageUrl,
        artworkStatus: a.status,
        seller: sellerName(a.sellerId),
        reviewer: reviewerName(a.reviewerId),
      };
      if (!counters.length) {
        // Older artworks: only the count was stored.
        items.push({ ...base, id: `${a._id}-legacy`, round: a.counterOfferCount, counterInr: null, previousOfferInr: a.currentOffer || null, note: `${a.counterOfferCount} counter offer(s) on record (details not kept for older reviews)`, at: a.updatedAt, result: outcomeOf(a) === 'agreed' ? 'accepted' : outcomeOf(a) === 'rejected' ? 'rejected' : 'open', recorded: false });
        continue;
      }
      counters.forEach(({ s, i }, n) => {
        const before = [...steps.slice(0, i)].reverse().find((x) => x.by === 'reviewer' && x.amount);
        const after = steps.slice(i + 1).find((x) => x.by === 'reviewer' || x.action === 'accepted' || x.action === 'rejected' || x.action === 'approved');
        let result = 'open';
        if (after) {
          if (['accepted', 'approved'].includes(after.action)) result = 'accepted';
          else if (after.action === 'rejected') result = 'rejected';
          else if (after.action === 'offer' || after.action === 'counter') result = 'countered';
        } else if (outcomeOf(a) === 'agreed') result = 'accepted';
        else if (outcomeOf(a) === 'rejected') result = 'rejected';
        items.push({
          ...base,
          id: `${a._id}-${i}`,
          round: n + 1,
          counterInr: s.amount ?? null,
          previousOfferInr: before?.amount ?? null,
          note: s.note || '',
          at: s.at,
          result,
          reply: after ? { by: after.by, action: after.action, amount: after.amount ?? null, note: after.note || '', at: after.at } : null,
          recorded: true,
        });
      });
    }
    items.sort((x, y) => new Date(y.at) - new Date(x.at));
    const count = (r) => items.filter((i) => i.result === r).length;
    res.json({
      success: true,
      summary: { total: items.length, open: count('open'), accepted: count('accepted'), rejected: count('rejected'), countered: count('countered'), artworks: rows.length },
      data: items,
    });
  } catch (error) {
    fail(res, error, 'counter-offers');
  }
};

/* ───────────────────────────── Live on the buyer website ───────────────────────────── */

exports.storefront = async (req, res) => {
  try {
    const q = String(req.query.search || '').trim().slice(0, 80);
    const filter = { $and: [{ 'storefront.published': true, status: { $in: ['active', 'reserved', 'sold'] } }, searchFilter(q)] };
    const [rows, rateInfo] = await Promise.all([
      Artwork.find(filter).sort({ 'storefront.publishedAt': -1 }).limit(300).select('title artistName category medium dimensions year imageUrl additionalImages videos videoUrl status storefront detailing sellerId createdAt').populate('sellerId', 'name city state').lean(),
      getRateInfo(),
    ]);
    const views = await ArtworkView.aggregate([{ $match: { artworkId: { $in: rows.map((r) => r._id) } } }, { $group: { _id: '$artworkId', v: { $sum: '$count' } } }]);
    const viewMap = Object.fromEntries(views.map((v) => [String(v._id), v.v]));
    const rate = rateInfo.rate;
    res.json({
      success: true,
      rate,
      data: rows.map((a) => ({
        id: String(a._id),
        title: a.title,
        artistName: a.artistName,
        category: a.category,
        medium: a.medium,
        dimensions: a.dimensions,
        year: a.year,
        imageUrl: a.imageUrl,
        photos: 1 + (a.additionalImages || []).length,
        videos: (a.videos || []).length || (a.videoUrl ? 1 : 0),
        status: a.status,
        priceInr: Number(a.storefront?.priceInr) || 0,
        priceUsd: a.storefront?.priceInr && rate ? inrToUsd(a.storefront.priceInr, rate) : null,
        publishedAt: a.storefront?.publishedAt || null,
        publishedBy: a.storefront?.publishedBy || '',
        detailed: !detailing.missing(a.detailing).length,
        views: viewMap[String(a._id)] || 0,
        seller: sellerName(a.sellerId),
      })),
    });
  } catch (error) {
    fail(res, error, 'storefront');
  }
};
