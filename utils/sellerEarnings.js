const DeliveryTask = require('../models/DeliveryTask');
const ProductPhysicalReview = require('../models/ProductPhysicalReview');
const Artwork = require('../models/Artwork');
const { paiseToRupees } = require('./money');

/**
 * A seller earns when Kalivo buys their artwork: the credit is fixed at pickup
 * and becomes theirs once the piece passes physical inspection. One line per
 * collected artwork:
 *
 *   locked     collected, in transit or awaiting / under inspection
 *   available  approved at inspection (credited to the wallet)
 *   reversed   rejected at inspection (credit cancelled)
 *
 * Amounts are rupees: `gross` is the accepted price, `net` the wallet credit.
 */
async function sellerEarnings(sellerId) {
  const tasks = await DeliveryTask.find({ sellerId, pickedUpAt: { $ne: null } })
    .select('artworkId artworkSnapshot creditPaise pickedUpAt pickupAddress')
    .lean();
  if (!tasks.length) return [];
  const [reviews, artworks] = await Promise.all([
    ProductPhysicalReview.find({ taskId: { $in: tasks.map((t) => t._id) } }).select('taskId status decidedAt').lean(),
    Artwork.find({ _id: { $in: tasks.map((t) => t.artworkId) } }).select('category').lean(),
  ]);
  const reviewByTask = new Map(reviews.map((r) => [String(r.taskId), r]));
  const categoryById = new Map(artworks.map((a) => [String(a._id), a.category]));

  return tasks.map((t) => {
    const review = reviewByTask.get(String(t._id));
    const state = review?.status === 'approved' ? 'available' : review?.status === 'rejected' ? 'reversed' : 'locked';
    return {
      taskId: String(t._id),
      artworkId: String(t.artworkId),
      title: t.artworkSnapshot?.title || '',
      imageUrl: t.artworkSnapshot?.imageUrl || '',
      category: categoryById.get(String(t.artworkId)) || 'Other',
      gross: Number(t.artworkSnapshot?.priceInr) || 0,
      net: paiseToRupees(t.creditPaise || 0),
      soldAt: t.pickedUpAt,
      decidedAt: review?.decidedAt || null,
      region: t.pickupAddress?.state || t.pickupAddress?.city || 'Unknown',
      state,
    };
  });
}

module.exports = { sellerEarnings };
