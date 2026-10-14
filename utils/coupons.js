const { roundUsd } = require('./pricing');

/**
 * Storefront coupon codes.
 *
 * Codes live here (or in COUPONS_JSON, which replaces the defaults) rather than
 * in the browser, so the discount the buyer sees in the cart is the same one the
 * checkout recomputes and charges. A code never stacks with a negotiated offer:
 * an offer is already a bespoke price.
 *
 * Shape: { code, label, percentOff?, amountOffUsd?, minSubtotalUsd?, maxDiscountUsd? }
 */
const DEFAULT_COUPONS = [
  { code: 'KALIVO10', label: '10% off your order', percentOff: 10 },
  { code: 'COLLECTOR15', label: '15% off orders over $10,000', percentOff: 15, minSubtotalUsd: 10000 },
];

function loadCoupons() {
  if (!process.env.COUPONS_JSON) return DEFAULT_COUPONS;
  try {
    const parsed = JSON.parse(process.env.COUPONS_JSON);
    return Array.isArray(parsed) ? parsed : DEFAULT_COUPONS;
  } catch {
    console.error('[coupons] COUPONS_JSON is not valid JSON; using defaults');
    return DEFAULT_COUPONS;
  }
}

function normaliseCode(code) {
  return String(code || '').trim().toUpperCase().slice(0, 40);
}

/** Public list for the storefront's offer panel. */
function listPublicCoupons() {
  return loadCoupons().map(({ code, label, percentOff, amountOffUsd, minSubtotalUsd }) => ({
    code,
    label,
    percentOff: percentOff || 0,
    amountOffUsd: amountOffUsd || 0,
    minSubtotalUsd: minSubtotalUsd || 0,
  }));
}

/**
 * @returns {{ coupon: object|null, discountUsd: number, error: string }}
 *          An empty code is not an error; it is simply no coupon.
 */
function applyCoupon(rawCode, subtotalUsd) {
  const code = normaliseCode(rawCode);
  if (!code) return { coupon: null, discountUsd: 0, error: '' };

  const coupon = loadCoupons().find((c) => normaliseCode(c.code) === code);
  if (!coupon) return { coupon: null, discountUsd: 0, error: `"${code}" is not a valid coupon code` };

  if (coupon.minSubtotalUsd && subtotalUsd < coupon.minSubtotalUsd) {
    return {
      coupon: null,
      discountUsd: 0,
      error: `${code} needs an order of at least $${Number(coupon.minSubtotalUsd).toLocaleString('en-US')}`,
    };
  }

  let discount = coupon.percentOff
    ? subtotalUsd * (Number(coupon.percentOff) / 100)
    : Number(coupon.amountOffUsd || 0);
  if (coupon.maxDiscountUsd) discount = Math.min(discount, Number(coupon.maxDiscountUsd));
  discount = Math.min(roundUsd(discount), subtotalUsd);

  return {
    coupon: { code: normaliseCode(coupon.code), label: coupon.label || code },
    discountUsd: discount,
    error: '',
  };
}

module.exports = { applyCoupon, listPublicCoupons, normaliseCode };
