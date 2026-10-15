const Coupon = require('../models/Coupon');
const Order = require('../models/Order');
const StoreSettings = require('../models/StoreSettings');
const { roundUsd } = require('./pricing');

/**
 * Storefront coupon codes, managed from the SELL admin panel (Buyer → Coupons).
 *
 * The cart and the checkout both call `applyCoupon`, so the discount a buyer
 * sees is the one they are charged. A code never stacks with a negotiated
 * offer: an offer is already a bespoke price.
 */

/** Orders in these states never consumed the code. */
const NON_CONSUMING_STATUSES = ['cancelled', 'payment_failed'];

/** The codes the storefront started with, created once so existing links keep working. */
const STARTER_COUPONS = [
  { code: 'KALIVO10', label: '10% off your order', type: 'percent', value: 10 },
  { code: 'COLLECTOR15', label: '15% off orders over $10,000', type: 'percent', value: 15, minSubtotalUsd: 10000 },
];

async function seedStarterCoupons() {
  const settings = await StoreSettings.findOneAndUpdate(
    { key: 'store' },
    { $setOnInsert: { key: 'store' } },
    { upsert: true, returnDocument: 'after' }
  );
  if (settings.couponsSeeded) return;
  if ((await Coupon.countDocuments()) === 0) {
    await Coupon.insertMany(STARTER_COUPONS.map((c) => ({ ...c, updatedBy: 'system' })));
  }
  settings.couponsSeeded = true;
  await settings.save();
}

/**
 * Runs the starter seed at most once per process. Lazy rather than at boot
 * because the serverless deployment never calls app.listen.
 */
let seeding = null;
function ensureSeeded() {
  if (!seeding) {
    seeding = seedStarterCoupons().catch((error) => {
      seeding = null;
      console.error('[coupons] starter seed failed:', error.message);
    });
  }
  return seeding;
}

function normaliseCode(code) {
  return String(code || '').trim().toUpperCase().slice(0, 40);
}

/** Uses per code, counted from orders. */
async function usageByCode(codes, buyerId) {
  if (!codes.length) return new Map();
  const match = { promoCode: { $in: codes }, status: { $nin: NON_CONSUMING_STATUSES } };
  if (buyerId) match.buyerId = buyerId;
  const rows = await Order.aggregate([{ $match: match }, { $group: { _id: '$promoCode', uses: { $sum: 1 } } }]);
  return new Map(rows.map((row) => [row._id, row.uses]));
}

function isLive(coupon, now = new Date()) {
  if (!coupon.isActive) return false;
  if (coupon.startsAt && coupon.startsAt > now) return false;
  if (coupon.expiresAt && coupon.expiresAt < now) return false;
  return true;
}

function toPublic(coupon) {
  return {
    code: coupon.code,
    label: coupon.label || coupon.code,
    percentOff: coupon.type === 'percent' ? coupon.value : 0,
    amountOffUsd: coupon.type === 'flat' ? coupon.value : 0,
    minSubtotalUsd: coupon.minSubtotalUsd || 0,
    expiresAt: coupon.expiresAt || null,
  };
}

/** Live, public codes for the storefront's offers bar and panel. Fully used codes are left out. */
async function listPublicCoupons() {
  await ensureSeeded();
  const coupons = (await Coupon.find({ isActive: true, isPublic: true }).sort({ createdAt: 1 }).lean()).filter((c) =>
    isLive(c)
  );
  const usage = await usageByCode(coupons.filter((c) => c.usageLimit).map((c) => c.code));
  return coupons.filter((c) => !c.usageLimit || (usage.get(c.code) || 0) < c.usageLimit).map(toPublic);
}

/**
 * @returns {Promise<{ coupon: object|null, discountUsd: number, error: string }>}
 *          An empty code is not an error; it is simply no coupon.
 */
async function applyCoupon(rawCode, subtotalUsd, { buyerId } = {}) {
  const code = normaliseCode(rawCode);
  if (!code) return { coupon: null, discountUsd: 0, error: '' };

  await ensureSeeded();
  const coupon = await Coupon.findOne({ code }).lean();
  const now = new Date();
  if (!coupon || !coupon.isActive) return { coupon: null, discountUsd: 0, error: `"${code}" is not a valid coupon code` };
  if (coupon.startsAt && coupon.startsAt > now) return { coupon: null, discountUsd: 0, error: `${code} is not active yet` };
  if (coupon.expiresAt && coupon.expiresAt < now) return { coupon: null, discountUsd: 0, error: `${code} has expired` };

  if (coupon.minSubtotalUsd && subtotalUsd < coupon.minSubtotalUsd) {
    return {
      coupon: null,
      discountUsd: 0,
      error: `${code} needs an order of at least $${Number(coupon.minSubtotalUsd).toLocaleString('en-US')}`,
    };
  }

  if (coupon.usageLimit) {
    const used = (await usageByCode([code])).get(code) || 0;
    if (used >= coupon.usageLimit) return { coupon: null, discountUsd: 0, error: `${code} has been fully redeemed` };
  }
  if (coupon.perBuyerLimit && buyerId) {
    const mine = (await usageByCode([code], buyerId)).get(code) || 0;
    if (mine >= coupon.perBuyerLimit) {
      return { coupon: null, discountUsd: 0, error: `You have already used ${code} on your account` };
    }
  }

  let discount = coupon.type === 'percent' ? subtotalUsd * (Number(coupon.value) / 100) : Number(coupon.value || 0);
  if (coupon.maxDiscountUsd) discount = Math.min(discount, Number(coupon.maxDiscountUsd));
  discount = Math.min(roundUsd(discount), subtotalUsd);

  return {
    coupon: { code: coupon.code, label: coupon.label || coupon.code },
    discountUsd: discount,
    error: '',
  };
}

module.exports = {
  applyCoupon,
  listPublicCoupons,
  normaliseCode,
  ensureSeeded,
  usageByCode,
};
