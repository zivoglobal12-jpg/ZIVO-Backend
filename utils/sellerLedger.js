const mongoose = require('mongoose');
const Order = require('../models/Order');
const Payout = require('../models/Payout');
const { getStoreSettings } = require('./storeSettings');

/**
 * A seller's money, computed from orders rather than stored, so it can never
 * drift from what buyers actually paid.
 *
 * Every sold line moves through:
 *   escrow     paid, not yet delivered (confirmed → shipped)
 *   escrow     delivered, still inside the buyer's return window
 *   on_hold    the buyer asked to return it
 *   available  completed, or delivered with the return window over
 *   reversed   returned / refunded — never paid out
 *
 * Amounts are in the artwork's listing units (the price the seller set), less
 * Kalivo's commission from Store Settings. Withdrawals that are requested,
 * processing or paid are subtracted from what is available.
 */

/** Must match RETURN_WINDOW_DAYS in buyerOrderController. */
const RETURN_WINDOW_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

const SOLD_STATUSES = [
  'confirmed',
  'processing',
  'packed',
  'shipped',
  'delivered',
  'completed',
  'return_requested',
  'returned',
  'refunded',
];
const TO_DISPATCH = ['confirmed', 'processing', 'packed'];

function round(value) {
  return Math.round(value * 100) / 100;
}

function lineState(order, now) {
  switch (order.status) {
    case 'completed':
      return 'available';
    case 'delivered': {
      const deliveredAt = order.tracking?.deliveredAt ? new Date(order.tracking.deliveredAt) : null;
      if (deliveredAt && now - deliveredAt > RETURN_WINDOW_DAYS * DAY_MS) return 'available';
      return 'escrow';
    }
    case 'return_requested':
      return 'on_hold';
    case 'returned':
    case 'refunded':
      return 'reversed';
    default:
      return 'escrow';
  }
}

function releaseDate(order) {
  if (order.status === 'delivered' && order.tracking?.deliveredAt) {
    return new Date(new Date(order.tracking.deliveredAt).getTime() + RETURN_WINDOW_DAYS * DAY_MS);
  }
  return null;
}

/** Every sold line of this seller, oldest first, with its money and state. */
async function sellerSales(sellerId) {
  const id = new mongoose.Types.ObjectId(String(sellerId));
  const settings = await getStoreSettings();
  const commissionPercent = Number(settings.sellerCommissionPercent) || 0;
  const now = new Date();

  const orders = await Order.find({ status: { $in: SOLD_STATUSES }, 'items.sellerId': id })
    .select('orderNumber status items amounts shippingAddress tracking payment createdAt updatedAt')
    .sort({ createdAt: 1 })
    .lean();

  const lines = [];
  for (const order of orders) {
    for (const item of order.items) {
      if (String(item.sellerId) !== String(id)) continue;
      const gross = Number(item.priceUsd) || 0;
      const fee = round((gross * commissionPercent) / 100);
      lines.push({
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        orderStatus: order.status,
        artworkId: String(item.artworkId),
        title: item.title,
        category: item.category || 'Other',
        imageUrl: item.imageUrl || '',
        gross,
        fee,
        net: round(gross - fee),
        state: lineState(order, now),
        releasesAt: releaseDate(order),
        soldAt: order.payment?.paidAt || order.createdAt,
        region: order.shippingAddress?.state || order.shippingAddress?.city || order.shippingAddress?.country || '',
        toDispatch: TO_DISPATCH.includes(order.status),
      });
    }
  }
  return { lines, commissionPercent };
}

/** Balances plus the payout history. */
async function sellerWallet(sellerId) {
  const { lines, commissionPercent } = await sellerSales(sellerId);
  const payouts = await Payout.find({ sellerId }).sort({ createdAt: -1 }).lean();

  const sum = (state) => round(lines.filter((l) => l.state === state).reduce((n, l) => n + l.net, 0));
  const cleared = sum('available');
  const committed = round(
    payouts.filter((p) => Payout.COMMITTED_STATUSES.includes(p.status)).reduce((n, p) => n + p.amount, 0)
  );
  const paidOut = round(payouts.filter((p) => p.status === 'paid').reduce((n, p) => n + p.amount, 0));
  const inFlight = round(
    payouts.filter((p) => p.status === 'requested' || p.status === 'processing').reduce((n, p) => n + p.amount, 0)
  );
  const counted = lines.filter((l) => l.state !== 'reversed');
  const yearStart = new Date(new Date().getFullYear(), 0, 1);

  return {
    commissionPercent,
    lines,
    payouts,
    balances: {
      available: Math.max(round(cleared - committed), 0),
      escrow: sum('escrow'),
      onHold: sum('on_hold'),
      lifetimeNet: round(counted.reduce((n, l) => n + l.net, 0)),
      lifetimeGross: round(counted.reduce((n, l) => n + l.gross, 0)),
      ytdGross: round(counted.filter((l) => new Date(l.soldAt) >= yearStart).reduce((n, l) => n + l.gross, 0)),
      feesPaid: round(counted.reduce((n, l) => n + l.fee, 0)),
      paidOut,
      inFlight,
    },
  };
}

module.exports = { sellerSales, sellerWallet, RETURN_WINDOW_DAYS, round };
