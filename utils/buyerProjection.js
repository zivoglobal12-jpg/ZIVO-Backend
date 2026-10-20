/**
 * Buyer-facing field whitelist for Artwork.
 *
 * Written as a whitelist rather than a `-internalField` blacklist so that any
 * field added to the Artwork schema later stays private by default. Internal
 * figures such as `minPrice`, `maxPrice`, `estimatedValue`, `priceReasoning`,
 * `notes`, `reviewerId`, the seller-to-reviewer negotiation fields and the
 * reservation fields must never reach the storefront or a buyer's cart.
 */
const BUYER_PROJECTION = [
  'title',
  'artistName',
  'category',
  'medium',
  'dimensions',
  'year',
  'description',
  'condition',
  'certificateNumber',
  'price',
  'storefront.priceInr',
  'storefront.published',
  'imageUrl',
  'additionalImages',
  'certificateUrl',
  'videoUrl',
  'videos',
  'location',
  'status',
  'sellerId',
  'createdAt',
  'updatedAt',
].join(' ');

/** Statuses a shopper may see. Work still inside the review pipeline is not public yet. */
const VISIBLE_STATUSES = ['active', 'reserved', 'sold'];

/**
 * Only artworks the admin bought, priced and published from Products reach
 * buyers. `price` stays the seller's accepted price; buyers pay
 * `storefront.priceInr`.
 */
const PUBLISHED = { 'storefront.published': true };
const BUYER_VISIBLE = { status: { $in: VISIBLE_STATUSES }, ...PUBLISHED };
const BUYER_PRICE_FIELD = 'storefront.priceInr';

/** What a buyer pays for this artwork, in rupees. */
function buyerPriceInr(artwork) {
  const set = Number(artwork?.storefront?.priceInr);
  return Number.isFinite(set) && set > 0 ? set : Number(artwork?.price) || 0;
}

/** On sale to buyers right now (published and not held or sold). */
function isBuyable(artwork) {
  return Boolean(artwork && artwork.status === 'active' && artwork.storefront?.published === true);
}

module.exports = { BUYER_PROJECTION, VISIBLE_STATUSES, PUBLISHED, BUYER_VISIBLE, BUYER_PRICE_FIELD, buyerPriceInr, isBuyable };
