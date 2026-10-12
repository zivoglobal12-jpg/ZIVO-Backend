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

module.exports = { BUYER_PROJECTION, VISIBLE_STATUSES };
