const { getUsdToInrRate } = require('./storeSettings');

/**
 * Two currencies, one source of truth.
 *
 *   Artwork.price is stored in RUPEES — it is what the seller types in the
 *   seller app, and what their wallet is paid from.
 *   The buyer storefront shows and charges in DOLLARS, converted here at the
 *   USD → INR rate from utils/storeSettings (the live market rate by default,
 *   or the admin's fixed rate in manual mode).
 *
 * Buyer-facing prices are exact to the cent. Orders keep both figures:
 * `priceUsd` (what the buyer was quoted) and `priceInr` (what the seller earns),
 * so a later rate change never alters a past sale on either side.
 */

function configurationError(message) {
  const error = new Error(message);
  error.code = 'PAYMENTS_NOT_CONFIGURED';
  return error;
}

/** The current rate; throws when none is configured, since a guessed rate misprices every artwork. */
async function getRate() {
  const rate = await getUsdToInrRate();
  if (!rate) {
    throw configurationError(
      'Prices cannot be shown in dollars: set the USD → INR rate in SELL admin → Store Settings (or USD_TO_INR_RATE on the backend)'
    );
  }
  return rate;
}

/** Rupees → the exact dollar price buyers see, to the cent (never below $0.01 for a priced work). */
function inrToUsd(inr, rate) {
  const value = Number(inr) || 0;
  if (value <= 0) return 0;
  return Math.max(Math.round((value / rate) * 100) / 100, 0.01);
}

/** A dollar amount (an offer, a counter) → rupees, for the seller's side. */
function usdToInr(usd, rate) {
  return Math.round((Number(usd) || 0) * rate);
}

/** Copy of an artwork object with `price` in dollars for the storefront. */
/** Buyer view: Kalivo's selling price in dollars; the seller's price and storefront internals stay private. */
function toBuyerArtwork(artwork, rate) {
  if (!artwork) return artwork;
  const { buyerPriceInr } = require('./buyerProjection');
  const { storefront, ...rest } = artwork;
  return { ...rest, price: inrToUsd(buyerPriceInr(artwork), rate) };
}

module.exports = { getRate, inrToUsd, usdToInr, toBuyerArtwork };
