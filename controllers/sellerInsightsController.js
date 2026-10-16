const mongoose = require('mongoose');
const crypto = require('crypto');
const Seller = require('../models/Seller');
const Artwork = require('../models/Artwork');
const ArtworkOffer = require('../models/ArtworkOffer');
const ArtworkView = require('../models/ArtworkView');
const Buyer = require('../models/Buyer');
const Payout = require('../models/Payout');
const Exhibition = require('../models/Exhibition');
const { sellerSales, sellerWallet, round } = require('../utils/sellerLedger');
const { kycSummary } = require('../utils/aadhaar');

/**
 * Everything the seller app shows about money and performance, computed from
 * live records. Mounted under /api/seller-auth behind protectSeller.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_WITHDRAWAL = 100;

function oid(id) {
  return new mongoose.Types.ObjectId(String(id));
}

function dayKey(date) {
  return new Date(date).toISOString().slice(0, 10);
}

function pctChange(current, previous) {
  if (!previous) return current ? 100 : 0;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/**
 * Chart buckets for a range: 7D = 7 days, 30D = 10 × 3 days, 3M = 12 weeks,
 * 1Y = 12 months. Each bucket is [start, end) with a short label.
 */
function buildBuckets(range, now = new Date()) {
  const end = new Date(now);
  const buckets = [];
  if (range === '1Y') {
    for (let i = 11; i >= 0; i--) {
      const start = new Date(end.getFullYear(), end.getMonth() - i, 1);
      const stop = new Date(end.getFullYear(), end.getMonth() - i + 1, 1);
      buckets.push({ start, end: stop, label: start.toLocaleString('en-US', { month: 'short' }) });
    }
    return buckets;
  }
  const spec = { '7D': [7, 1], '30D': [10, 3], '3M': [12, 7] }[range] || [7, 1];
  const [count, days] = spec;
  const today = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  for (let i = count - 1; i >= 0; i--) {
    const start = new Date(today.getTime() - (i * days + (days - 1)) * DAY_MS);
    const stop = new Date(start.getTime() + days * DAY_MS);
    const label =
      days === 1
        ? start.toLocaleString('en-US', { weekday: 'short' })
        : start.toLocaleString('en-US', { day: 'numeric', month: 'short' });
    buckets.push({ start, end: stop, label });
  }
  return buckets;
}

function normaliseRange(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

async function viewsBetween(sellerId, start, end) {
  const rows = await ArtworkView.aggregate([
    { $match: { sellerId: oid(sellerId), day: { $gte: dayKey(start), $lt: dayKey(end) } } },
    { $group: { _id: '$day', views: { $sum: '$count' } } },
  ]);
  return new Map(rows.map((r) => [r._id, r.views]));
}

function sumViews(viewMap, start, end) {
  let total = 0;
  for (let t = new Date(start); t < end; t = new Date(t.getTime() + DAY_MS)) {
    total += viewMap.get(dayKey(t)) || 0;
  }
  return total;
}

async function sellerArtworkIds(sellerId) {
  const rows = await Artwork.find({ sellerId }).select('_id').lean();
  return rows.map((r) => r._id);
}

function topShares(rows, valueKey, limit = 4) {
  const total = rows.reduce((n, r) => n + r[valueKey], 0);
  const sorted = [...rows].sort((a, b) => b[valueKey] - a[valueKey]);
  const head = sorted.slice(0, limit);
  const rest = sorted.slice(limit);
  if (rest.length) {
    head.push({
      name: 'Other',
      ...Object.fromEntries(
        Object.keys(rest[0])
          .filter((k) => typeof rest[0][k] === 'number')
          .map((k) => [k, rest.reduce((n, r) => n + r[k], 0)])
      ),
    });
  }
  return head.map((r) => ({ ...r, share: total ? Math.round((r[valueKey] / total) * 1000) / 10 : 0 }));
}

// ---------------------------------------------------------------- dashboard ---

/** @route GET /api/seller-auth/dashboard?range=7D|30D|3M|1Y */
exports.getDashboard = async (req, res) => {
  try {
    const sellerId = req.seller._id;
    const range = normaliseRange(req.query.range, ['7D', '30D', '3M', '1Y'], '7D');
    const buckets = buildBuckets(range);
    const rangeStart = buckets[0].start;
    const rangeEnd = buckets[buckets.length - 1].end;
    const prevStart = new Date(rangeStart.getTime() - (rangeEnd - rangeStart));

    const [wallet, artworkCounts, artworkIds, seller] = await Promise.all([
      sellerWallet(sellerId),
      Artwork.aggregate([{ $match: { sellerId: oid(sellerId) } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      sellerArtworkIds(sellerId),
      Seller.findById(sellerId).select('documents name'),
    ]);
    const counts = Object.fromEntries(artworkCounts.map((r) => [r._id, r.n]));
    const lines = wallet.lines.filter((l) => l.state !== 'reversed');

    const [viewMap, offersInRange, liveExhibitions] = await Promise.all([
      viewsBetween(sellerId, rangeStart, rangeEnd),
      ArtworkOffer.countDocuments({ artworkId: { $in: artworkIds }, createdAt: { $gte: rangeStart, $lt: rangeEnd } }),
      Exhibition.find({ isPublished: true, endsAt: { $gte: new Date() } }).select('title startsAt endsAt submissionDeadline').lean(),
    ]);

    // Month-on-month sales for the headline card.
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const grossIn = (from, to) =>
      round(lines.filter((l) => new Date(l.soldAt) >= from && new Date(l.soldAt) < to).reduce((n, l) => n + l.gross, 0));
    const monthSales = grossIn(monthStart, now);
    const lastMonthSales = grossIn(lastMonthStart, monthStart);

    const chart = buckets.map((b) => {
      const inBucket = lines.filter((l) => new Date(l.soldAt) >= b.start && new Date(l.soldAt) < b.end);
      return {
        label: b.label,
        amount: round(inBucket.reduce((n, l) => n + l.gross, 0)),
        sales: inBucket.length,
        views: sumViews(viewMap, b.start, b.end),
      };
    });
    const peak = chart.reduce((best, c, i) => (c.amount > chart[best].amount ? i : best), 0);

    const salesInRange = lines.filter((l) => new Date(l.soldAt) >= rangeStart && new Date(l.soldAt) < rangeEnd);
    const grossRange = round(salesInRange.reduce((n, l) => n + l.gross, 0));
    const grossPrev = grossIn(prevStart, rangeStart);
    const views = chart.reduce((n, c) => n + c.views, 0);

    const regions = topShares(
      Object.values(
        lines.reduce((acc, l) => {
          const name = l.region || 'Unknown';
          acc[name] = acc[name] || { name, orders: 0, amount: 0 };
          acc[name].orders += 1;
          acc[name].amount = round(acc[name].amount + l.gross);
          return acc;
        }, {})
      ),
      'amount',
      3
    );
    const categories = topShares(
      Object.values(
        lines.reduce((acc, l) => {
          acc[l.category] = acc[l.category] || { name: l.category, amount: 0, orders: 0 };
          acc[l.category].amount = round(acc[l.category].amount + l.gross);
          acc[l.category].orders += 1;
          return acc;
        }, {})
      ),
      'amount',
      3
    );

    const toDispatch = new Set(wallet.lines.filter((l) => l.toDispatch).map((l) => l.orderId)).size;
    const escrowOrders = new Set(wallet.lines.filter((l) => l.state === 'escrow').map((l) => l.orderId)).size;
    const kyc = kycSummary(seller);
    const openExhibition = liveExhibitions.find((e) => new Date() <= new Date(e.submissionDeadline || e.startsAt));

    // Prompts shown in the swipeable cards, only when they apply.
    const cards = [];
    if (!kyc.canUpload) {
      cards.push({ id: 'kyc', tone: 'warning', title: 'Verify your Aadhaar', subtitle: kyc.message, action: 'Verify now', route: '/complete-profile?focus=kyc' });
    }
    if (wallet.balances.available > 0) {
      cards.push({
        id: 'payout',
        tone: 'success',
        title: 'Ready to withdraw',
        amount: wallet.balances.available,
        subtitle: 'Cleared sales, past the return window',
        action: 'Withdraw',
        route: '/wallet/withdrawal',
      });
    }
    if (toDispatch > 0) {
      cards.push({
        id: 'dispatch',
        tone: 'info',
        title: `${toDispatch} order${toDispatch === 1 ? '' : 's'} awaiting dispatch`,
        subtitle: 'Kalivo logistics will collect these from you',
        action: 'View wallet',
        route: '/(tabs)/wallet',
      });
    }
    if (openExhibition) {
      cards.push({
        id: 'exhibition',
        tone: 'neutral',
        title: openExhibition.title,
        subtitle: `Entries open until ${new Date(openExhibition.submissionDeadline || openExhibition.startsAt).toDateString()}`,
        action: 'Submit entries',
        route: '/more/exhibitions',
      });
    }
    if ((counts.pending_review || 0) + (counts.under_review || 0) > 0) {
      const n = (counts.pending_review || 0) + (counts.under_review || 0);
      cards.push({ id: 'review', tone: 'neutral', title: `${n} artwork${n === 1 ? '' : 's'} in review`, subtitle: 'Our curators are checking them now', action: 'Open collection', route: '/(tabs)/collection' });
    }

    res.json({
      success: true,
      data: {
        range,
        commissionPercent: wallet.commissionPercent,
        stats: {
          monthSales,
          monthChangePct: pctChange(monthSales, lastMonthSales),
          toDispatch,
          liveArtworks: counts.active || 0,
          inReview: (counts.pending_review || 0) + (counts.under_review || 0),
          sold: counts.sold || 0,
        },
        finance: {
          gross: grossRange,
          grossChangePct: pctChange(grossRange, grossPrev),
          available: wallet.balances.available,
          escrow: wallet.balances.escrow,
          escrowOrders,
        },
        chart: { buckets: chart, peakIndex: chart[peak].amount > 0 ? peak : -1, max: Math.max(...chart.map((c) => c.amount), 0) },
        funnel: { views, offers: offersInRange, sales: salesInRange.length },
        regions,
        categories,
        cards,
        kyc,
      },
    });
  } catch (error) {
    console.error('Error building seller dashboard:', error);
    res.status(500).json({ success: false, message: 'Failed to load your dashboard' });
  }
};

// ------------------------------------------------------------------- wallet ---

function maskAccount(accountNo) {
  const digits = String(accountNo || '');
  return digits.length > 4 ? `•••• ${digits.slice(-4)}` : digits;
}

/** @route GET /api/seller-auth/wallet */
exports.getWallet = async (req, res) => {
  try {
    const [wallet, seller] = await Promise.all([
      sellerWallet(req.seller._id),
      Seller.findById(req.seller._id).select('documents'),
    ]);
    const bank = seller?.documents?.bankDetails || {};

    const saleTx = wallet.lines.map((l) => ({
      id: `sale-${l.orderId}-${l.artworkId}`,
      kind: 'sale',
      title: l.title,
      reference: l.orderNumber,
      date: l.soldAt,
      gross: l.gross,
      fee: l.fee,
      amount: l.net,
      status: l.state, // escrow | on_hold | available | reversed
      releasesAt: l.releasesAt,
      imageUrl: l.imageUrl,
    }));
    const payoutTx = wallet.payouts.map((p) => ({
      id: `payout-${p._id}`,
      kind: 'withdrawal',
      title: 'Withdrawal to bank',
      reference: p.reference,
      date: p.createdAt,
      amount: p.amount,
      status: p.status, // requested | processing | paid | rejected
      note: p.adminNote,
      transferReference: p.transferReference,
      paidAt: p.paidAt,
    }));

    res.json({
      success: true,
      data: {
        commissionPercent: wallet.commissionPercent,
        minWithdrawal: MIN_WITHDRAWAL,
        balances: wallet.balances,
        bank: {
          onFile: Boolean(bank.accountNo && bank.ifsc),
          bankName: bank.bankName || '',
          accountName: bank.accountName || '',
          accountMasked: maskAccount(bank.accountNo),
          ifsc: bank.ifsc || '',
          status: bank.status || 'pending',
        },
        escrow: saleTx.filter((t) => t.status === 'escrow' || t.status === 'on_hold'),
        transactions: [...saleTx, ...payoutTx].sort((a, b) => new Date(b.date) - new Date(a.date)),
      },
    });
  } catch (error) {
    console.error('Error loading seller wallet:', error);
    res.status(500).json({ success: false, message: 'Failed to load your wallet' });
  }
};

/** @route POST /api/seller-auth/wallet/withdraw  { amount, note? } */
exports.requestWithdrawal = async (req, res) => {
  try {
    const amount = round(Number(req.body.amount));
    if (!Number.isFinite(amount) || amount < MIN_WITHDRAWAL) {
      return res.status(400).json({ success: false, message: `The minimum withdrawal is ${MIN_WITHDRAWAL}` });
    }

    const seller = await Seller.findById(req.seller._id).select('documents');
    const bank = seller?.documents?.bankDetails || {};
    if (!bank.accountNo || !bank.ifsc) {
      return res.status(400).json({ success: false, code: 'BANK_REQUIRED', message: 'Add your bank account in your profile before withdrawing' });
    }
    if (!kycSummary(seller).aadhaarOnFile) {
      return res.status(403).json({ success: false, code: 'KYC_REQUIRED', message: 'Verify your Aadhaar before withdrawing' });
    }

    const wallet = await sellerWallet(req.seller._id);
    if (amount > wallet.balances.available) {
      return res.status(400).json({
        success: false,
        message: `You can withdraw up to ${wallet.balances.available} right now`,
        available: wallet.balances.available,
      });
    }

    const payout = await Payout.create({
      sellerId: req.seller._id,
      reference: `PO-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      amount,
      bank: { bankName: bank.bankName, accountName: bank.accountName, accountNo: bank.accountNo, ifsc: bank.ifsc },
      sellerNote: String(req.body.note || '').slice(0, 300),
    });

    // Two requests racing past the balance check: undo this one if the total now overshoots.
    const recheck = await sellerWallet(req.seller._id);
    const committed = recheck.payouts
      .filter((p) => Payout.COMMITTED_STATUSES.includes(p.status))
      .reduce((n, p) => n + p.amount, 0);
    const cleared = recheck.lines.filter((l) => l.state === 'available').reduce((n, l) => n + l.net, 0);
    if (committed - cleared > 0.009) {
      await payout.deleteOne();
      return res.status(409).json({ success: false, message: 'Your balance changed while this was being requested. Please try again.' });
    }

    res.status(201).json({
      success: true,
      message: 'Withdrawal requested. Kalivo will transfer it to your bank account.',
      data: { reference: payout.reference, amount: payout.amount, status: payout.status, createdAt: payout.createdAt, available: round(cleared - committed) },
    });
  } catch (error) {
    console.error('Error requesting withdrawal:', error);
    res.status(500).json({ success: false, message: 'Failed to request the withdrawal' });
  }
};

// ---------------------------------------------------------------- analytics ---

/** @route GET /api/seller-auth/analytics?range=7D|30D|1Y */
exports.getAnalytics = async (req, res) => {
  try {
    const sellerId = req.seller._id;
    const range = normaliseRange(req.query.range, ['7D', '30D', '1Y'], '30D');
    const buckets = buildBuckets(range);
    const start = buckets[0].start;
    const end = buckets[buckets.length - 1].end;
    const prevStart = new Date(start.getTime() - (end - start));

    const artworks = await Artwork.find({ sellerId }).select('_id title price status createdAt').lean();
    const ids = artworks.map((a) => a._id);

    const [viewMap, prevViewMap, offers, saves, { lines }] = await Promise.all([
      viewsBetween(sellerId, start, end),
      viewsBetween(sellerId, prevStart, start),
      ArtworkOffer.find({ artworkId: { $in: ids } }).select('artworkId buyerId askingPriceUsd amountUsd acceptedPriceUsd status createdAt').lean(),
      Buyer.countDocuments({ savedArtworks: { $in: ids } }),
      sellerSales(sellerId),
    ]);

    const views = buckets.map((b) => ({ label: b.label, views: sumViews(viewMap, b.start, b.end) }));
    const totalViews = views.reduce((n, v) => n + v.views, 0);
    const prevViews = sumViews(prevViewMap, prevStart, start);

    // Where interest comes from: buyers' default address on their offers, plus sale destinations.
    const buyerIds = [...new Set(offers.map((o) => String(o.buyerId)))];
    const buyers = await Buyer.find({ _id: { $in: buyerIds } }).select('addresses').lean();
    const buyerRegion = new Map(
      buyers.map((b) => {
        const a = (b.addresses || []).find((x) => x.isDefaultShipping) || (b.addresses || [])[0];
        return [String(b._id), a?.state || a?.city || a?.country || 'Unknown'];
      })
    );
    const demand = {};
    for (const o of offers) {
      const name = buyerRegion.get(String(o.buyerId)) || 'Unknown';
      demand[name] = (demand[name] || 0) + 1;
    }
    for (const l of lines) {
      const name = l.region || 'Unknown';
      demand[name] = (demand[name] || 0) + 1;
    }
    const regions = topShares(
      Object.entries(demand).map(([name, interest]) => ({ name, interest })),
      'interest',
      4
    );

    // Listed value of the portfolio at the end of each of the last five years.
    const thisYear = new Date().getFullYear();
    const portfolio = [];
    for (let y = thisYear - 4; y <= thisYear; y++) {
      const yearEnd = new Date(y + 1, 0, 1);
      const value = artworks
        .filter((a) => a.status !== 'rejected' && new Date(a.createdAt) < yearEnd)
        .reduce((n, a) => n + (Number(a.price) || 0), 0);
      portfolio.push({ year: String(y), value: round(value) });
    }

    const live = artworks.filter((a) => a.status === 'active');
    const sold = lines.filter((l) => l.state !== 'reversed');
    const openOffers = offers.filter((o) => ArtworkOffer.OPEN_STATUSES.includes(o.status));
    const decided = offers.filter((o) => ['accepted', 'rejected', 'expired', 'withdrawn'].includes(o.status));
    const accepted = offers.filter((o) => o.status === 'accepted' || o.acceptedPriceUsd);
    const discounts = accepted
      .filter((o) => o.askingPriceUsd)
      .map((o) => 1 - (o.acceptedPriceUsd || o.amountUsd) / o.askingPriceUsd);
    const createdById = new Map(artworks.map((a) => [String(a._id), new Date(a.createdAt)]));
    const daysToSell = sold
      .map((l) => (new Date(l.soldAt) - (createdById.get(l.artworkId) || new Date(l.soldAt))) / DAY_MS)
      .filter((d) => d >= 0)
      .sort((a, b) => a - b);
    const median = daysToSell.length ? daysToSell[Math.floor(daysToSell.length / 2)] : null;

    res.json({
      success: true,
      data: {
        range,
        views: { series: views, total: totalViews, changePct: pctChange(totalViews, prevViews) },
        regions,
        portfolio,
        metrics: {
          listedValue: round(live.reduce((n, a) => n + (Number(a.price) || 0), 0)),
          liveArtworks: live.length,
          totalArtworks: artworks.length,
          openOfferVolume: round(openOffers.reduce((n, o) => n + (o.amountUsd || 0), 0)),
          openOffers: openOffers.length,
          offersPerArtwork: artworks.length ? Math.round((offers.length / artworks.length) * 10) / 10 : 0,
          acceptanceRate: decided.length ? Math.round((accepted.length / decided.length) * 1000) / 10 : null,
          averageDiscountPct: discounts.length ? Math.round((discounts.reduce((n, d) => n + d, 0) / discounts.length) * 1000) / 10 : null,
          soldCount: sold.length,
          averageSale: sold.length ? round(sold.reduce((n, l) => n + l.gross, 0) / sold.length) : 0,
          sellThroughPct: sold.length + live.length ? Math.round((sold.length / (sold.length + live.length)) * 1000) / 10 : 0,
          medianDaysToSell: median === null ? null : Math.round(median),
          saves,
          viewsPerArtwork: live.length ? Math.round((totalViews / live.length) * 10) / 10 : 0,
          returns: lines.filter((l) => l.state === 'reversed' || l.state === 'on_hold').length,
        },
      },
    });
  } catch (error) {
    console.error('Error building seller analytics:', error);
    res.status(500).json({ success: false, message: 'Failed to load analytics' });
  }
};

// -------------------------------------------------------------- exhibitions ---

function serializeForSeller(exhibition, sellerId, artworkById) {
  const mine = exhibition.entries.filter((e) => String(e.sellerId) === String(sellerId));
  const accepted = exhibition.entries.filter((e) => e.status === 'accepted');
  return {
    id: String(exhibition._id),
    title: exhibition.title,
    theme: exhibition.theme,
    description: exhibition.description,
    venue: exhibition.venue,
    curatorName: exhibition.curatorName,
    coverImageUrl: exhibition.coverImageUrl,
    startsAt: exhibition.startsAt,
    endsAt: exhibition.endsAt,
    submissionDeadline: exhibition.submissionDeadline || exhibition.startsAt,
    minPrice: exhibition.minPrice,
    maxEntriesPerSeller: exhibition.maxEntriesPerSeller,
    phase: exhibition.phase(),
    acceptsEntries: exhibition.acceptsEntries(),
    acceptedCount: accepted.length,
    myEntries: mine
      .filter((e) => e.status !== 'withdrawn')
      .map((e) => {
        const art = artworkById.get(String(e.artworkId));
        return {
          artworkId: String(e.artworkId),
          title: art?.title || 'Artwork',
          imageUrl: art?.imageUrl || '',
          price: art?.price || 0,
          status: e.status,
          note: e.note,
          submittedAt: e.submittedAt,
        };
      }),
  };
}

/** @route GET /api/seller-auth/exhibitions */
exports.listExhibitions = async (req, res) => {
  try {
    const exhibitions = await Exhibition.find({ isPublished: true }).sort({ startsAt: -1 }).limit(60);
    const myArtworkIds = exhibitions.flatMap((x) =>
      x.entries.filter((e) => String(e.sellerId) === String(req.seller._id)).map((e) => e.artworkId)
    );
    const [entered, eligible] = await Promise.all([
      Artwork.find({ _id: { $in: myArtworkIds } }).select('title imageUrl price').lean(),
      Artwork.find({ sellerId: req.seller._id, status: 'active' }).select('title imageUrl price').sort({ createdAt: -1 }).lean(),
    ]);
    const byId = new Map(entered.map((a) => [String(a._id), a]));
    const list = exhibitions.map((x) => serializeForSeller(x, req.seller._id, byId));
    const order = { live: 0, upcoming: 1, completed: 2 };
    list.sort((a, b) => order[a.phase] - order[b.phase] || new Date(a.startsAt) - new Date(b.startsAt));

    res.json({
      success: true,
      data: {
        exhibitions: list,
        eligibleArtworks: eligible.map((a) => ({ id: String(a._id), title: a.title, imageUrl: a.imageUrl, price: a.price })),
        summary: {
          live: list.filter((x) => x.phase === 'live').length,
          upcoming: list.filter((x) => x.phase === 'upcoming').length,
          myAccepted: list.reduce((n, x) => n + x.myEntries.filter((e) => e.status === 'accepted').length, 0),
          myPending: list.reduce((n, x) => n + x.myEntries.filter((e) => e.status === 'pending').length, 0),
        },
      },
    });
  } catch (error) {
    console.error('Error listing exhibitions for seller:', error);
    res.status(500).json({ success: false, message: 'Failed to load exhibitions' });
  }
};

/** @route POST /api/seller-auth/exhibitions/:id/entries  { artworkId } */
exports.submitEntry = async (req, res) => {
  try {
    const exhibition = await Exhibition.findById(req.params.id);
    if (!exhibition || !exhibition.isPublished) return res.status(404).json({ success: false, message: 'Exhibition not found' });
    if (!exhibition.acceptsEntries()) return res.status(409).json({ success: false, message: 'Entries for this exhibition are closed' });

    const artwork = await Artwork.findOne({ _id: req.body.artworkId, sellerId: req.seller._id }).select('status price title');
    if (!artwork) return res.status(404).json({ success: false, message: 'Pick one of your own artworks' });
    if (artwork.status !== 'active') {
      return res.status(409).json({ success: false, message: 'Only live artworks (approved and on sale) can be entered' });
    }
    if (exhibition.minPrice && artwork.price < exhibition.minPrice) {
      return res.status(409).json({ success: false, message: `This exhibition takes works priced ${exhibition.minPrice} or more` });
    }

    const mine = exhibition.entries.filter((e) => String(e.sellerId) === String(req.seller._id) && e.status !== 'withdrawn');
    if (mine.some((e) => String(e.artworkId) === String(artwork._id))) {
      return res.status(409).json({ success: false, message: 'This artwork is already entered' });
    }
    if (mine.length >= exhibition.maxEntriesPerSeller) {
      return res.status(409).json({ success: false, message: `You can enter up to ${exhibition.maxEntriesPerSeller} artworks here` });
    }

    const previous = exhibition.entries.find(
      (e) => String(e.sellerId) === String(req.seller._id) && String(e.artworkId) === String(artwork._id)
    );
    if (previous) {
      Object.assign(previous, { status: 'pending', note: '', submittedAt: new Date(), decidedAt: null });
    } else {
      exhibition.entries.push({ artworkId: artwork._id, sellerId: req.seller._id });
    }
    await exhibition.save();
    res.status(201).json({ success: true, message: `"${artwork.title}" submitted for review` });
  } catch (error) {
    console.error('Error submitting exhibition entry:', error);
    res.status(500).json({ success: false, message: 'Failed to submit the artwork' });
  }
};

/** @route DELETE /api/seller-auth/exhibitions/:id/entries/:artworkId */
exports.withdrawEntry = async (req, res) => {
  try {
    const exhibition = await Exhibition.findById(req.params.id);
    const entry = exhibition?.entries.find(
      (e) => String(e.sellerId) === String(req.seller._id) && String(e.artworkId) === String(req.params.artworkId)
    );
    if (!entry || entry.status === 'withdrawn') return res.status(404).json({ success: false, message: 'Entry not found' });
    if (exhibition.phase() !== 'upcoming') {
      return res.status(409).json({ success: false, message: 'Entries cannot be withdrawn once the exhibition has opened' });
    }
    entry.status = 'withdrawn';
    entry.decidedAt = new Date();
    await exhibition.save();
    res.json({ success: true, message: 'Entry withdrawn' });
  } catch (error) {
    console.error('Error withdrawing exhibition entry:', error);
    res.status(500).json({ success: false, message: 'Failed to withdraw the entry' });
  }
};

/** @route GET /api/seller-auth/kyc — what the upload wizard checks before it starts. */
exports.getKyc = async (req, res) => {
  try {
    const seller = await Seller.findById(req.seller._id).select('documents');
    res.json({ success: true, data: kycSummary(seller) });
  } catch (error) {
    console.error('Error reading seller KYC:', error);
    res.status(500).json({ success: false, message: 'Failed to read your verification status' });
  }
};
