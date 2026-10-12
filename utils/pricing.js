/**
 * Order totals.
 *
 * The product page already promises "Handled by specialized fine art logistics
 * professionals. Fully insured" with no separate charge, so shipping is
 * complimentary rather than invented at checkout. There is no tax line either:
 * prices are USD, buyers are international, and the applicable rate depends on
 * the ship-to jurisdiction — a real figure needs an accountant's decision, not a
 * placeholder in code. Both are single named constants so adding them later is a
 * one-line change in the place that already computes totals.
 */
const SHIPPING_FLAT_USD = 0;
const TAX_RATE = 0;

function roundUsd(value) {
  return Math.round(Number(value) * 100) / 100;
}

/**
 * @param {Object} input
 * @param {Array<{priceUsd:number}>} input.lines    priced lines, already buyer-safe
 * @param {number} [input.discountUsd]              accepted-offer saving, never a guessed coupon
 * @param {boolean} [input.pricingLocked]           false while any line is unavailable
 */
function computeAmounts({ lines = [], discountUsd = 0, pricingLocked = true }) {
  const subtotalUsd = roundUsd(lines.reduce((sum, line) => sum + Number(line.priceUsd || 0), 0));
  const appliedDiscount = Math.min(Math.max(roundUsd(discountUsd), 0), subtotalUsd);
  const shippingUsd = lines.length ? SHIPPING_FLAT_USD : 0;
  const taxUsd = roundUsd(Math.max(subtotalUsd - appliedDiscount, 0) * TAX_RATE);
  const totalUsd = roundUsd(Math.max(subtotalUsd - appliedDiscount, 0) + shippingUsd + taxUsd);

  return {
    subtotalUsd,
    discountUsd: appliedDiscount,
    shippingUsd,
    taxUsd,
    totalUsd,
    pricingLocked: pricingLocked && lines.length > 0 && totalUsd > 0,
  };
}

module.exports = { SHIPPING_FLAT_USD, TAX_RATE, computeAmounts, roundUsd };
