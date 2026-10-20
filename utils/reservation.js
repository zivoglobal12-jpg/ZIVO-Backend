const Artwork = require('../models/Artwork');
const Order = require('../models/Order');
const ArtworkOffer = require('../models/ArtworkOffer');
const BuyerNotification = require('../models/BuyerNotification');

/**
 * Reservations and expiry for one-of-a-kind art.
 *
 * Every state change is a compare-and-set on `{ _id, status }` rather than a
 * read-then-write, because the backend runs as a serverless function where two
 * concurrent requests can interleave freely and multi-document transactions are
 * not available on the free Atlas tier. If the filter matches no document, the
 * caller lost the race and is told so instead of being handed a false success.
 */

async function claimArtwork(artworkId, buyerId, until) {
  const won = await Artwork.findOneAndUpdate(
    // Only a published artwork can be bought.
    { _id: artworkId, status: 'active', 'storefront.published': true },
    { $set: { status: 'reserved', reservedForBuyerId: buyerId, reservedUntil: until } },
    { returnDocument: 'after' }
  );
  if (won) return { ok: true, artwork: won };

  // A buyer retrying their own failed payment must be able to renew the lock
  // they already hold, otherwise the first abandoned checkout would lock them
  // out of the piece permanently.
  const renewed = await Artwork.findOneAndUpdate(
    { _id: artworkId, status: 'reserved', reservedForBuyerId: buyerId },
    { $set: { status: 'reserved', reservedUntil: until } },
    { returnDocument: 'after' }
  );
  if (renewed) return { ok: true, artwork: renewed };

  return { ok: false };
}

async function releaseArtwork(artworkId, buyerId) {
  const query = buyerId
    ? { _id: artworkId, status: 'reserved', reservedForBuyerId: buyerId }
    : { _id: artworkId, status: 'reserved' };
  return Artwork.findOneAndUpdate(
    query,
    { $set: { status: 'active', reservedForBuyerId: null, reservedUntil: null } },
    { returnDocument: 'after' }
  );
}

async function releaseArtworks(artworkIds, buyerId) {
  const released = [];
  const blocked = [];
  for (const id of artworkIds) {
    const doc = await releaseArtwork(id, buyerId);
    if (doc) released.push(doc._id);
    else blocked.push(id);
  }
  return { released, blocked };
}

async function markArtworksSold(artworkIds, buyerId) {
  for (const id of artworkIds) {
    const sold = await Artwork.findOneAndUpdate(
      { _id: id, status: 'reserved', reservedForBuyerId: buyerId },
      { $set: { status: 'sold', reservedUntil: null } },
      { returnDocument: 'after' }
    );
    if (!sold) {
      console.error(
        `[reservation] artwork ${id} could not be marked sold for buyer ${buyerId} — ` +
          'it is no longer reserved to them'
      );
    }
  }
}

/** Titles for a sweep batch in one query, so an expiry notice can name the piece. */
async function titlesFor(offers) {
  const ids = Array.from(new Set(offers.map((offer) => String(offer.artworkId))));
  if (!ids.length) return {};
  const docs = await Artwork.find({ _id: { $in: ids } }).select('title');
  return docs.reduce((map, doc) => {
    map[String(doc._id)] = doc.title;
    return map;
  }, {});
}

/**
 * Release a reservation held by an offer accept once the buyer's payment window
 * lapses. Only touches pieces still reserved to that buyer.
 */
async function releaseExpiredOfferReservations(now) {
  const stale = await ArtworkOffer.find({
    status: 'accepted',
    acceptedExpiresAt: { $ne: null, $lt: now },
  }).limit(200);

  let released = 0;
  const titles = await titlesFor(stale);
  for (const offer of stale) {
    // The buyer may have paid already, in which case the artwork belongs to that
    // order and must not be put back on sale by an expiry sweep.
    const order = offer.orderId ? await Order.findById(offer.orderId).select('status') : null;
    const orderStillLive = order && !['cancelled', 'payment_failed', 'refunded'].includes(order.status);

    if (!orderStillLive) {
      await releaseArtwork(offer.artworkId, offer.buyerId);
      released += 1;
    }

    offer.status = 'expired';
    offer.history.push({
      from: 'system',
      status: 'expired',
      message: orderStillLive
        ? `Payment window closed; order ${order.status}`
        : 'Payment window closed',
    });
    await offer.save();

    if (!orderStillLive) {
      await BuyerNotification.notify(offer.buyerId, {
        kind: 'offer',
        title: `Hold released on "${titles[String(offer.artworkId)] || 'artwork'}"`,
        body: 'The payment window closed, so the piece is back on sale. You can offer on it again.',
        link: '/profile/offers',
      });
    }
  }
  return released;
}

async function expireOpenOffers(now) {
  const stale = await ArtworkOffer.find({
    status: { $in: ArtworkOffer.OPEN_STATUSES },
    expiresAt: { $lt: now },
  }).limit(200);
  const titles = await titlesFor(stale);
  for (const offer of stale) {
    const lapsed = offer.status;
    offer.status = 'expired';
    offer.history.push({ from: 'system', status: 'expired', message: 'No response received' });
    await offer.save();

    const title = titles[String(offer.artworkId)] || 'artwork';
    await BuyerNotification.notify(offer.buyerId, {
      kind: 'offer',
      title: lapsed === 'countered' ? `Counter-offer on "${title}" expired` : `Offer on "${title}" expired`,
      body:
        lapsed === 'countered'
          ? 'The agreed counter was not accepted in time, so it no longer holds.'
          : 'No curator answered within the window. The piece is still listed if you want to try again.',
      link: '/profile/offers',
    });
  }
  return stale.length;
}

async function expirePendingOrders(now) {
  const stale = await Order.find({
    status: 'pending_payment',
    expiresAt: { $ne: null, $lt: now },
  }).limit(200);
  for (const order of stale) {
    await releaseArtworks(order.items.map((i) => i.artworkId), order.buyerId);
    order.status = 'payment_failed';
    order.timeline.push({
      status: 'payment_failed',
      note: 'Payment window expired before capture',
      by: 'system',
    });
    await order.save();
    await BuyerNotification.notify(order.buyerId, {
      kind: 'order',
      title: `Order ${order.orderNumber} expired`,
      body: 'The payment window closed before the money arrived, so the artworks are back on sale.',
      link: `/profile/orders/${order._id}`,
    });
  }
  return stale.length;
}

/**
 * Orphan sweep: a piece reserved to a buyer but referenced by no live order is
 * a leak from an abandoned checkout or a crashed request, so it returns to sale.
 */
async function releaseOrphanReservations(now) {
  const held = await Order.aggregate([
    { $match: { status: { $in: ['pending_payment', 'confirmed', 'processing', 'packed'] } } },
    { $unwind: '$items' },
    { $group: { _id: '$items.artworkId' } },
  ]);
  const heldIds = held.map((row) => row._id);

  const filter = { status: 'reserved', reservedUntil: { $lt: now } };
  if (heldIds.length) filter._id = { $nin: heldIds };

  const orphans = await Artwork.find(filter).limit(200);
  for (const artwork of orphans) {
    await releaseArtwork(artwork._id);
  }
  return orphans.length;
}

let lastSweepAt = 0;
const SWEEP_INTERVAL_MS = 20000;

/**
 * Lazy expiry sweep, run opportunistically from read and write paths. There is
 * no cron here on purpose: `cron.js`'s `setInterval` cannot fire reliably inside
 * a short-lived serverless invocation, so expiry is settled when somebody next
 * looks at the data. Throttled per container so a busy catalog page does not
 * turn every request into four extra queries.
 */
async function sweepStaleCommerceState() {
  const now = new Date();
  if (now.getTime() - lastSweepAt < SWEEP_INTERVAL_MS) return { skipped: true };
  lastSweepAt = now.getTime();
  try {
    return {
      skipped: false,
      expiredOrders: await expirePendingOrders(now),
      expiredOffers: await expireOpenOffers(now),
      releasedReservations: await releaseExpiredOfferReservations(now),
      releasedOrphans: await releaseOrphanReservations(now),
    };
  } catch (error) {
    console.error('[reservation] sweep failed:', error.message);
    return { skipped: false, error: true };
  }
}

module.exports = {
  claimArtwork,
  expireOpenOffers,
  expirePendingOrders,
  markArtworksSold,
  releaseArtwork,
  releaseArtworks,
  releaseExpiredOfferReservations,
  releaseOrphanReservations,
  sweepStaleCommerceState,
};
