/**
 * Wallet money is held as integer paise. Rupee amounts from the outside world
 * (artwork prices, a seller typing ₹5,000) are converted exactly once, here,
 * so no balance is ever the result of floating-point addition.
 */

function rupeesToPaise(rupees) {
  const value = Number(rupees);
  if (!Number.isFinite(value)) return NaN;
  return Math.round(value * 100);
}

function paiseToRupees(paise) {
  return Math.round(Number(paise) || 0) / 100;
}

/** Commission on an integer amount, rounded to the nearest paisa (half up). */
function percentOf(paise, percent) {
  return Math.round((paise * Math.round((Number(percent) || 0) * 100)) / 10000);
}

function isPositivePaise(value) {
  return Number.isSafeInteger(value) && value > 0;
}

module.exports = { rupeesToPaise, paiseToRupees, percentOf, isPositivePaise };
