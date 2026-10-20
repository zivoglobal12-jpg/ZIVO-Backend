const Coupon = require('../models/Coupon');
const Order = require('../models/Order');
const Buyer = require('../models/Buyer');
const ArtworkOffer = require('../models/ArtworkOffer');
const NewsletterSubscriber = require('../models/NewsletterSubscriber');
const ContactMessage = require('../models/ContactMessage');
const StoreSettings = require('../models/StoreSettings');
const { ensureSeeded, listPublicCoupons, normaliseCode, usageByCode } = require('../utils/coupons');
const { getStoreSettings, invalidate, getRateInfo, refreshLiveRate } = require('../utils/storeSettings');
const { readContent } = require('./storefrontContentController');

/**
 * Storefront administration for the SELL panel: coupons, store settings and
 * the buyer-commerce dashboard. Mounted under /api/admin/buyer behind `protect`.
 */

/** Orders that represent money actually taken (and not handed back). */
const REVENUE_STATUSES = ['confirmed', 'processing', 'packed', 'shipped', 'delivered', 'completed'];

function adminName(req) {
  return req.admin?.email || 'admin';
}

// ---------------------------------------------------------------- Coupons ---

const COUPON_FIELDS = [
  'label',
  'type',
  'value',
  'minSubtotalUsd',
  'maxDiscountUsd',
  'startsAt',
  'expiresAt',
  'usageLimit',
  'perBuyerLimit',
  'isActive',
  'isPublic',
];

function couponPayload(body) {
  const out = {};
  for (const field of COUPON_FIELDS) {
    if (body[field] === undefined) continue;
    if (['startsAt', 'expiresAt'].includes(field)) out[field] = body[field] ? new Date(body[field]) : null;
    else if (['value', 'minSubtotalUsd', 'maxDiscountUsd', 'usageLimit', 'perBuyerLimit'].includes(field)) {
      out[field] = Number(body[field]) || 0;
    } else if (['isActive', 'isPublic'].includes(field)) out[field] = Boolean(body[field]);
    else out[field] = String(body[field]).trim();
  }
  if (body.code !== undefined) out.code = normaliseCode(body.code);
  return out;
}

function validateCoupon(coupon) {
  if (!coupon.code) return 'A coupon code is required';
  if (!['percent', 'flat'].includes(coupon.type)) return 'Type must be percent or flat';
  if (!(coupon.value > 0)) return 'The discount value must be more than 0';
  if (coupon.type === 'percent' && coupon.value > 90) return 'A percent discount cannot be more than 90%';
  if (coupon.startsAt && Number.isNaN(coupon.startsAt.getTime())) return 'Start date is not valid';
  if (coupon.expiresAt && Number.isNaN(coupon.expiresAt.getTime())) return 'Expiry date is not valid';
  if (coupon.startsAt && coupon.expiresAt && coupon.expiresAt <= coupon.startsAt) {
    return 'The expiry must be after the start date';
  }
  return null;
}

function serializeCoupon(coupon, uses = 0) {
  const now = new Date();
  let state = 'live';
  if (!coupon.isActive) state = 'inactive';
  else if (coupon.startsAt && coupon.startsAt > now) state = 'scheduled';
  else if (coupon.expiresAt && coupon.expiresAt < now) state = 'expired';
  else if (coupon.usageLimit && uses >= coupon.usageLimit) state = 'used_up';

  return {
    id: String(coupon._id),
    code: coupon.code,
    label: coupon.label,
    type: coupon.type,
    value: coupon.value,
    minSubtotalUsd: coupon.minSubtotalUsd,
    maxDiscountUsd: coupon.maxDiscountUsd,
    startsAt: coupon.startsAt,
    expiresAt: coupon.expiresAt,
    usageLimit: coupon.usageLimit,
    perBuyerLimit: coupon.perBuyerLimit,
    isActive: coupon.isActive,
    isPublic: coupon.isPublic,
    uses,
    state,
    updatedBy: coupon.updatedBy,
    createdAt: coupon.createdAt,
    updatedAt: coupon.updatedAt,
  };
}

/** @route GET /api/admin/buyer/coupons */
exports.listCoupons = async (req, res) => {
  try {
    await ensureSeeded();
    const filter = {};
    if (req.query.search) filter.code = { $regex: normaliseCode(req.query.search).replace(/[^A-Z0-9_-]/g, '') };
    const coupons = await Coupon.find(filter).sort({ createdAt: -1 }).lean();
    const usage = await usageByCode(coupons.map((c) => c.code));
    const discounts = await Order.aggregate([
      { $match: { promoCode: { $in: coupons.map((c) => c.code) }, status: { $in: REVENUE_STATUSES } } },
      { $group: { _id: '$promoCode', discountUsd: { $sum: '$amounts.discountUsd' }, revenueUsd: { $sum: '$amounts.totalUsd' } } },
    ]);
    const money = new Map(discounts.map((row) => [row._id, row]));
    res.json({
      success: true,
      data: coupons.map((c) => ({
        ...serializeCoupon(c, usage.get(c.code) || 0),
        discountGivenUsd: money.get(c.code)?.discountUsd || 0,
        revenueUsd: money.get(c.code)?.revenueUsd || 0,
      })),
    });
  } catch (error) {
    console.error('Error listing coupons:', error);
    res.status(500).json({ success: false, message: 'Failed to load coupons' });
  }
};

/** @route POST /api/admin/buyer/coupons */
exports.createCoupon = async (req, res) => {
  try {
    const payload = { type: 'percent', isActive: true, isPublic: true, ...couponPayload(req.body) };
    const invalid = validateCoupon(payload);
    if (invalid) return res.status(400).json({ success: false, message: invalid });
    if (await Coupon.exists({ code: payload.code })) {
      return res.status(409).json({ success: false, message: `${payload.code} already exists` });
    }
    const coupon = await Coupon.create({ ...payload, updatedBy: adminName(req) });
    res.status(201).json({ success: true, message: 'Coupon created', data: serializeCoupon(coupon.toObject()) });
  } catch (error) {
    console.error('Error creating coupon:', error);
    res.status(400).json({ success: false, message: error.message || 'Failed to create coupon' });
  }
};

/** @route PUT /api/admin/buyer/coupons/:id */
exports.updateCoupon = async (req, res) => {
  try {
    const coupon = await Coupon.findById(req.params.id);
    if (!coupon) return res.status(404).json({ success: false, message: 'Coupon not found' });

    const patch = couponPayload(req.body);
    // Renaming a code would orphan the orders that already carry it.
    if (patch.code && patch.code !== coupon.code) {
      return res.status(400).json({ success: false, message: 'A coupon code cannot be renamed; create a new one instead' });
    }
    delete patch.code;

    const merged = { ...coupon.toObject(), ...patch };
    const invalid = validateCoupon(merged);
    if (invalid) return res.status(400).json({ success: false, message: invalid });

    Object.assign(coupon, patch, { updatedBy: adminName(req) });
    await coupon.save();
    const uses = (await usageByCode([coupon.code])).get(coupon.code) || 0;
    res.json({ success: true, message: 'Coupon updated', data: serializeCoupon(coupon.toObject(), uses) });
  } catch (error) {
    console.error('Error updating coupon:', error);
    res.status(400).json({ success: false, message: error.message || 'Failed to update coupon' });
  }
};

/** @route DELETE /api/admin/buyer/coupons/:id */
exports.deleteCoupon = async (req, res) => {
  try {
    const coupon = await Coupon.findById(req.params.id);
    if (!coupon) return res.status(404).json({ success: false, message: 'Coupon not found' });
    const uses = (await usageByCode([coupon.code])).get(coupon.code) || 0;
    if (uses > 0) {
      // Orders reference the code; deactivating keeps their history readable.
      return res.status(409).json({
        success: false,
        message: `${coupon.code} is on ${uses} order${uses === 1 ? '' : 's'}. Deactivate it instead of deleting.`,
      });
    }
    await coupon.deleteOne();
    res.json({ success: true, message: 'Coupon deleted' });
  } catch (error) {
    console.error('Error deleting coupon:', error);
    res.status(500).json({ success: false, message: 'Failed to delete coupon' });
  }
};

// --------------------------------------------------------------- Settings ---

function serializeSettings(doc, rateInfo = null) {
  const envRate = Number(process.env.USD_TO_INR_RATE);
  return {
    usdToInrRate: doc.usdToInrRate || null,
    rateMode: doc.rateMode === 'manual' ? 'manual' : 'live',
    liveUsdToInrRate: doc.liveUsdToInrRate || null,
    liveRateUpdatedAt: doc.liveRateUpdatedAt || null,
    liveRateSource: doc.liveRateSource || '',
    // The rate prices and checkout are using right now, and where it came from.
    effectiveRate: rateInfo ? rateInfo.rate : null,
    effectiveRateSource: rateInfo ? rateInfo.source : '',
    envUsdToInrRate: Number.isFinite(envRate) && envRate > 0 ? envRate : null,
    paymentLimitInr: doc.paymentLimitInr || 0,
    sellerCommissionPercent: doc.sellerCommissionPercent || 0,
    currency: (process.env.RAZORPAY_CURRENCY || 'INR').toUpperCase(),
    paymentsConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
    liveKeys: String(process.env.RAZORPAY_KEY_ID || '').startsWith('rzp_live_'),
    announcements: (doc.announcements || []).map((a) => ({
      id: String(a._id),
      text: a.text,
      link: a.link,
      isActive: a.isActive,
    })),
    updatedBy: doc.updatedBy || '',
    updatedAt: doc.updatedAt || null,
  };
}

/** @route GET /api/admin/buyer/settings */
exports.getSettings = async (req, res) => {
  try {
    invalidate();
    const rateInfo = await getRateInfo().catch(() => null);
    res.json({ success: true, data: serializeSettings(await getStoreSettings(), rateInfo) });
  } catch (error) {
    console.error('Error loading store settings:', error);
    res.status(500).json({ success: false, message: 'Failed to load store settings' });
  }
};

/** @route PUT /api/admin/buyer/settings */
exports.updateSettings = async (req, res) => {
  try {
    const update = { updatedBy: adminName(req) };

    if (req.body.usdToInrRate !== undefined) {
      const rate = req.body.usdToInrRate === null || req.body.usdToInrRate === '' ? null : Number(req.body.usdToInrRate);
      if (rate !== null && (!Number.isFinite(rate) || rate <= 0 || rate > 1000)) {
        return res.status(400).json({ success: false, message: 'Enter a USD → INR rate between 0 and 1000' });
      }
      update.usdToInrRate = rate;
    }
    if (req.body.rateMode !== undefined) {
      if (!['live', 'manual'].includes(req.body.rateMode)) {
        return res.status(400).json({ success: false, message: 'Rate mode must be live or manual' });
      }
      update.rateMode = req.body.rateMode;
    }
    if (req.body.paymentLimitInr !== undefined) {
      const limit = Number(req.body.paymentLimitInr) || 0;
      if (limit < 0) return res.status(400).json({ success: false, message: 'The payment limit cannot be negative' });
      update.paymentLimitInr = limit;
    }
    if (req.body.sellerCommissionPercent !== undefined) {
      const pct = Number(req.body.sellerCommissionPercent);
      if (!Number.isFinite(pct) || pct < 0 || pct > 60) {
        return res.status(400).json({ success: false, message: 'Commission must be between 0 and 60 percent' });
      }
      update.sellerCommissionPercent = pct;
    }
    if (req.body.announcements !== undefined) {
      if (!Array.isArray(req.body.announcements) || req.body.announcements.length > 10) {
        return res.status(400).json({ success: false, message: 'Up to 10 announcements are allowed' });
      }
      const cleaned = req.body.announcements
        .map((a) => ({
          text: String(a.text || '').trim().slice(0, 160),
          link: String(a.link || '').trim(),
          isActive: a.isActive !== false,
        }))
        .filter((a) => a.text);
      update.announcements = cleaned;
    }

    const doc = await StoreSettings.findOneAndUpdate({ key: 'store' }, { $set: update }, { upsert: true, returnDocument: 'after' });
    invalidate();
    const rateInfo = await getRateInfo().catch(() => null);
    const fresh = await getStoreSettings();
    res.json({ success: true, message: 'Store settings saved', data: serializeSettings(fresh || doc.toObject(), rateInfo) });
  } catch (error) {
    console.error('Error saving store settings:', error);
    res.status(500).json({ success: false, message: 'Failed to save store settings' });
  }
};

/** @route POST /api/admin/buyer/settings/refresh-rate — fetch the market USD → INR rate now. */
exports.refreshRate = async (req, res) => {
  try {
    const live = await refreshLiveRate();
    const rateInfo = await getRateInfo();
    res.json({
      success: true,
      message: `Live rate updated: 1 USD = ₹${live.rate} (${live.source})`,
      data: serializeSettings(await getStoreSettings(), rateInfo),
    });
  } catch (error) {
    console.error('Error refreshing the live rate:', error.message);
    res.status(502).json({ success: false, message: 'The live exchange rate could not be fetched right now. Try again shortly.' });
  }
};

// -------------------------------------------------------------- Dashboard ---

/** @route GET /api/admin/buyer/dashboard?days=30 */
exports.getDashboard = async (req, res) => {
  try {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 7), 365);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    since.setHours(0, 0, 0, 0);

    const [
      revenueAll,
      revenueWindow,
      byStatus,
      daily,
      topArtworks,
      recentOrders,
      buyersTotal,
      buyersNew,
      newsletterTotal,
      openOffers,
      newEnquiries,
      liveCoupons,
    ] = await Promise.all([
      Order.aggregate([
        { $match: { status: { $in: REVENUE_STATUSES } } },
        { $group: { _id: null, revenueUsd: { $sum: '$amounts.totalUsd' }, orders: { $sum: 1 }, discountUsd: { $sum: '$amounts.discountUsd' } } },
      ]),
      Order.aggregate([
        { $match: { status: { $in: REVENUE_STATUSES }, createdAt: { $gte: since } } },
        { $group: { _id: null, revenueUsd: { $sum: '$amounts.totalUsd' }, orders: { $sum: 1 } } },
      ]),
      Order.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Order.aggregate([
        { $match: { createdAt: { $gte: since } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            orders: { $sum: 1 },
            revenueUsd: { $sum: { $cond: [{ $in: ['$status', REVENUE_STATUSES] }, '$amounts.totalUsd', 0] } },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      Order.aggregate([
        { $match: { status: { $in: REVENUE_STATUSES } } },
        { $unwind: '$items' },
        {
          $group: {
            _id: '$items.artworkId',
            title: { $first: '$items.title' },
            artistName: { $first: '$items.artistName' },
            imageUrl: { $first: '$items.imageUrl' },
            revenueUsd: { $sum: '$items.priceUsd' },
          },
        },
        { $sort: { revenueUsd: -1 } },
        { $limit: 5 },
      ]),
      Order.find().sort({ createdAt: -1 }).limit(6).populate('buyerId', 'name email').lean(),
      Buyer.countDocuments(),
      Buyer.countDocuments({ createdAt: { $gte: since } }),
      NewsletterSubscriber.countDocuments(),
      ArtworkOffer.countDocuments({ status: { $in: ArtworkOffer.OPEN_STATUSES } }),
      ContactMessage.countDocuments({ status: 'new' }),
      listPublicCoupons(),
    ]);

    // Fill the gaps so the chart has one point per day.
    const byDay = new Map(daily.map((d) => [d._id, d]));
    const series = [];
    for (let i = 0; i < days; i++) {
      const date = new Date(since.getTime() + i * 24 * 60 * 60 * 1000);
      const key = date.toISOString().slice(0, 10);
      series.push({ date: key, orders: byDay.get(key)?.orders || 0, revenueUsd: byDay.get(key)?.revenueUsd || 0 });
    }

    const statusCounts = Object.fromEntries(byStatus.map((s) => [s._id, s.count]));
    const all = revenueAll[0] || { revenueUsd: 0, orders: 0, discountUsd: 0 };
    const windowed = revenueWindow[0] || { revenueUsd: 0, orders: 0 };

    res.json({
      success: true,
      data: {
        days,
        totals: {
          revenueUsd: all.revenueUsd,
          paidOrders: all.orders,
          averageOrderUsd: all.orders ? all.revenueUsd / all.orders : 0,
          discountUsd: all.discountUsd,
          revenueWindowUsd: windowed.revenueUsd,
          paidOrdersWindow: windowed.orders,
          buyers: buyersTotal,
          newBuyers: buyersNew,
          newsletter: newsletterTotal,
        },
        attention: {
          awaitingPayment: statusCounts.pending_payment || 0,
          toDispatch: (statusCounts.confirmed || 0) + (statusCounts.processing || 0) + (statusCounts.packed || 0),
          returnRequests: statusCounts.return_requested || 0,
          openOffers,
          newEnquiries,
          liveCoupons: liveCoupons.length,
        },
        statusCounts,
        series,
        topArtworks: topArtworks.map((a) => ({ ...a, artworkId: String(a._id) })),
        recentOrders: recentOrders.map((o) => ({
          id: String(o._id),
          orderNumber: o.orderNumber,
          status: o.status,
          totalUsd: o.amounts?.totalUsd || 0,
          promoCode: o.promoCode || '',
          buyer: o.buyerId ? { name: o.buyerId.name, email: o.buyerId.email } : null,
          createdAt: o.createdAt,
        })),
      },
    });
  } catch (error) {
    console.error('Error building buyer dashboard:', error);
    res.status(500).json({ success: false, message: 'Failed to load the buyer dashboard' });
  }
};

// ------------------------------------------------------------- Storefront ---

/**
 * @route GET /api/buyer/storefront
 * @access Public — the offers bar reads its announcements and coupon lines here.
 */
exports.getStorefront = async (req, res) => {
  try {
    const [settings, coupons, { content }] = await Promise.all([getStoreSettings(), listPublicCoupons(), readContent()]);
    res.json({
      success: true,
      data: {
        announcements: (settings.announcements || [])
          .filter((a) => a.isActive)
          .map((a) => ({ id: String(a._id), text: a.text, link: a.link })),
        coupons,
        content,
      },
    });
  } catch (error) {
    console.error('Error loading storefront settings:', error);
    res.status(500).json({ success: false, message: 'Failed to load storefront' });
  }
};
