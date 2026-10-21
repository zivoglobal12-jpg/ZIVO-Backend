const mongoose = require('mongoose');
const Artwork = require('../models/Artwork');
const Seller = require('../models/Seller');
const PayoutAppeal = require('../models/PayoutAppeal');
const WithdrawalRequest = require('../models/WithdrawalRequest');
const SellerNotification = require('../models/SellerNotification');
const { withTransaction, audit } = require('../utils/walletService');
const { releaseCredit } = require('../utils/sellerCredit');
const { publicBank, decrypt } = require('../utils/bankDetails');
const withdrawals = require('../utils/withdrawalService');
const razorpayX = require('../utils/razorpayX');
const { sendError, adminActor, rupees } = require('./opsShared');

/**
 * Admin → Products → Payout Appeals. Mounted at /api/admin/payout-appeals.
 *
 *   Unlock appeals   a seller asks for an artwork's locked credit to be released
 *                    → approve (locked → available) / reject / request more info
 *   Withdrawals      open withdrawal requests → "Pay" sends the money through
 *                    RazorpayX to the seller's bank; "Sync" reads the transfer
 *                    status and marks paid (with UTR) or failed (funds returned).
 */

function inr(paise) {
  return `₹${rupees(paise).toLocaleString('en-IN')}`;
}

function serializeAppeal(ap) {
  const seller = ap.sellerId && typeof ap.sellerId === 'object' ? ap.sellerId : null;
  const artwork = ap.artworkId && typeof ap.artworkId === 'object' ? ap.artworkId : null;
  return {
    id: String(ap._id),
    appealNumber: ap.appealNumber,
    status: ap.status,
    amount: rupees(ap.amountPaise),
    seller: seller ? { id: String(seller._id), name: seller.name, phone: seller.phone, email: seller.email || '' } : null,
    artwork: artwork
      ? { id: String(artwork._id), title: artwork.title, imageUrl: artwork.imageUrl, creditStatus: artwork.sellerCredit?.status || '' }
      : null,
    bank: publicBank(ap.bank),
    notes: ap.sellerNotes,
    adminRemarks: ap.adminRemarks,
    history: ap.history || [],
    createdAt: ap.createdAt,
    updatedAt: ap.updatedAt,
    decidedAt: ap.decidedAt,
    decidedBy: ap.decidedBy,
  };
}

exports.getSummary = async (req, res) => {
  try {
    const [byStatus, openWithdrawals] = await Promise.all([
      PayoutAppeal.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
      WithdrawalRequest.countDocuments({ status: { $in: withdrawals.OPEN_STATUSES } }),
    ]);
    const counts = Object.fromEntries(byStatus.map((r) => [r._id, r.n]));
    res.json({
      success: true,
      data: {
        pending: counts.pending || 0,
        infoRequested: counts.info_requested || 0,
        approved: counts.approved || 0,
        rejected: counts.rejected || 0,
        openWithdrawals,
        payoutsEnabled: razorpayX.configured(),
      },
    });
  } catch (error) {
    sendError(res, error, 'appeals-summary');
  }
};

exports.listAppeals = async (req, res) => {
  try {
    const filter = {};
    if (PayoutAppeal.STATUSES.includes(req.query.status)) filter.status = req.query.status;
    const rows = await PayoutAppeal.find(filter)
      .sort({ updatedAt: -1 })
      .limit(200)
      .populate('sellerId', 'name phone email')
      .populate('artworkId', 'title imageUrl sellerCredit')
      .lean();
    res.json({ success: true, data: rows.map(serializeAppeal) });
  } catch (error) {
    sendError(res, error, 'appeals-list');
  }
};

/** Run a decision on a pending appeal; `change(appeal, session)` does the work. */
async function decide(req, res, label, change) {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Appeal not found' });
  const actor = adminActor(req);
  try {
    const result = await withTransaction(async (session) => {
      const appeal = await PayoutAppeal.findById(req.params.id).session(session);
      if (!appeal) throw Object.assign(new Error('Appeal not found'), { status: 404 });
      if (appeal.status !== 'pending') throw Object.assign(new Error(`This appeal is ${appeal.status.replace('_', ' ')}, not pending`), { status: 409 });
      const from = appeal.status;
      const out = await change(appeal, session, actor);
      appeal.decidedAt = new Date();
      appeal.decidedBy = actor.name;
      appeal.history.push({ to: appeal.status, by: 'admin', name: actor.name, note: appeal.adminRemarks, at: new Date() });
      await appeal.save({ session });
      await audit(session, {
        entityType: 'PayoutAppeal',
        entityId: appeal._id,
        action: appeal.status,
        fromStatus: from,
        toStatus: appeal.status,
        actorType: 'admin',
        actorId: actor.id,
        actorName: actor.name,
        reason: appeal.adminRemarks,
      });
      return { appeal, ...out };
    });
    return result;
  } catch (error) {
    sendError(res, error, label);
    return null;
  }
}

/** POST /:id/approve { note? } — locked → available. */
exports.approve = async (req, res) => {
  const result = await decide(req, res, 'appeal-approve', async (appeal, session, actor) => {
    const artwork = await Artwork.findById(appeal.artworkId).session(session);
    if (!artwork) throw Object.assign(new Error('Artwork not found'), { status: 404 });
    if (artwork.sellerCredit?.status !== 'locked') {
      throw Object.assign(new Error('This credit is no longer locked'), { status: 409 });
    }
    const moved = await releaseCredit(session, artwork, {
      via: 'appeal',
      actorType: 'admin',
      actorId: actor.id,
      remarks: `Unlocked on appeal ${appeal.appealNumber}`,
    });
    await artwork.save({ session });
    appeal.status = 'approved';
    appeal.adminRemarks = String(req.body.note || '').trim().slice(0, 500) || 'Approved';
    return { moved, title: artwork.title };
  });
  if (!result) return;
  await SellerNotification.notify(result.appeal.sellerId, {
    kind: 'wallet',
    title: 'Amount unlocked',
    body: `${inr(result.moved)} for "${result.title}" is now in your available balance. You can withdraw it from your wallet.`,
  });
  res.json({ success: true, message: `Approved — ${inr(result.moved)} moved to the seller's available balance` });
};

function requireText(req, res, field, label) {
  const text = String(req.body[field] || '').trim();
  if (text.length < 5) {
    res.status(400).json({ success: false, message: `${label} is required` });
    return null;
  }
  return text.slice(0, 500);
}

/** POST /:id/reject { reason } — stays locked. */
exports.reject = async (req, res) => {
  const reason = requireText(req, res, 'reason', 'A reason for the seller');
  if (!reason) return;
  const result = await decide(req, res, 'appeal-reject', async (appeal) => {
    appeal.status = 'rejected';
    appeal.adminRemarks = reason;
    return {};
  });
  if (!result) return;
  await SellerNotification.notify(result.appeal.sellerId, {
    kind: 'wallet',
    title: 'Unlock request rejected',
    body: `Your unlock request ${result.appeal.appealNumber} was rejected: ${reason}. The amount stays locked; you can submit a new request.`,
  });
  res.json({ success: true, message: 'Appeal rejected' });
};

/** POST /:id/request-info { message } — seller edits and resubmits. */
exports.requestInfo = async (req, res) => {
  const message = requireText(req, res, 'message', 'A message telling the seller what to fix');
  if (!message) return;
  const result = await decide(req, res, 'appeal-info', async (appeal) => {
    appeal.status = 'info_requested';
    appeal.adminRemarks = message;
    return {};
  });
  if (!result) return;
  await SellerNotification.notify(result.appeal.sellerId, {
    kind: 'wallet',
    title: 'More details needed',
    body: `Kalivo needs more details on your unlock request ${result.appeal.appealNumber}: ${message}. Open your wallet to update and resubmit it.`,
  });
  res.json({ success: true, message: 'Seller asked for more details' });
};

/* ───────────────────────── Withdrawals: Pay through RazorpayX ───────────────────────── */

async function settleFromPayout(requestId, payout, actor) {
  const request = await WithdrawalRequest.findById(requestId);
  request.set('payout.status', payout.status);
  if (payout.utr) request.set('payout.utr', payout.utr);
  request.set('payout.lastSyncedAt', new Date());
  if (payout.status_details?.description) request.set('payout.failureReason', payout.status_details.description);
  await request.save();

  if (razorpayX.SETTLED.includes(payout.status) && payout.utr && request.status !== 'paid') {
    // Paid only on RazorpayX's confirmation, with the bank's UTR as the reference.
    return withdrawals.transition(requestId, 'paid', actor, { paymentReference: payout.utr, remarks: `RazorpayX ${payout.id}` });
  }
  if (razorpayX.FAILED.includes(payout.status) && !['failed', 'paid'].includes(request.status)) {
    const reason = `RazorpayX payout ${payout.status}${payout.status_details?.description ? `: ${payout.status_details.description}` : ''}`;
    // The gateway reports no money reached the seller, so the reservation is released.
    return withdrawals.transition(requestId, 'failed', actor, { reason, confirmNoTransfer: true });
  }
  return request;
}

/** POST /api/admin/payout-appeals/withdrawals/:id/pay — one click: approve and send through RazorpayX. */
exports.payWithdrawal = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Withdrawal not found' });
    if (!razorpayX.configured()) {
      return res.status(503).json({
        success: false,
        message: 'RazorpayX payouts are not set up yet (RAZORPAYX_ACCOUNT_NUMBER). Pay from your bank and use "Mark as paid" with the UTR instead.',
      });
    }
    const actor = adminActor(req);
    let request = await WithdrawalRequest.findById(req.params.id);
    if (!request) return res.status(404).json({ success: false, message: 'Withdrawal not found' });
    if (request.payout?.payoutId) return res.status(409).json({ success: false, message: 'A payout was already started for this request. Use Sync status.' });
    if (!['pending', 'under_review', 'approved'].includes(request.status)) {
      return res.status(409).json({ success: false, message: `A ${request.status.replace('_', ' ')} withdrawal cannot be paid` });
    }
    if (request.status !== 'approved') {
      await withdrawals.transition(request._id, 'approved', actor, { remarks: 'Approved for payout' });
    }

    const seller = await Seller.findById(request.sellerId).select('name phone email').lean();
    const accountNumber = decrypt(request.bank.accountNumberEncrypted);
    const amountPaise = request.amountPaise - (request.feePaise || 0);

    let payout;
    try {
      payout = await razorpayX.createBankPayout({
        amountPaise,
        holderName: request.bank.accountHolder,
        accountNumber,
        ifsc: request.bank.ifsc,
        email: seller?.email,
        phone: seller?.phone,
        referenceId: request.requestNumber,
        narration: 'Kalivo seller payout',
        idempotencyKey: `wd-${request._id}`,
      });
    } catch (error) {
      // Nothing was sent: leave the request approved so the admin can retry or pay manually.
      return res.status(error.status || 502).json({ success: false, message: error.message });
    }

    request = await WithdrawalRequest.findById(request._id);
    request.payout = {
      provider: 'razorpayx',
      payoutId: payout.id,
      status: payout.status,
      utr: payout.utr || '',
      mode: payout.mode,
      initiatedAt: new Date(),
      initiatedBy: actor.name,
      lastSyncedAt: new Date(),
    };
    await request.save();
    await withdrawals.transition(request._id, 'processing', actor, { remarks: `RazorpayX payout ${payout.id} (${payout.mode})` });
    await settleFromPayout(request._id, payout, actor);

    const fresh = await WithdrawalRequest.findById(request._id).lean();
    res.json({
      success: true,
      message:
        fresh.status === 'paid'
          ? `Paid — UTR ${fresh.paymentReference}`
          : `Payout started (${payout.status}). It is marked paid automatically once the bank confirms.`,
      data: { status: fresh.status, payout: fresh.payout },
    });
  } catch (error) {
    sendError(res, error, 'withdrawal-pay');
  }
};

/** POST /api/admin/payout-appeals/withdrawals/:id/sync — read the RazorpayX status now. */
exports.syncWithdrawal = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Withdrawal not found' });
    const request = await WithdrawalRequest.findById(req.params.id).lean();
    if (!request?.payout?.payoutId) return res.status(409).json({ success: false, message: 'No RazorpayX payout on this request' });
    const payout = await razorpayX.fetchPayout(request.payout.payoutId);
    await settleFromPayout(request._id, payout, adminActor(req));
    const fresh = await WithdrawalRequest.findById(request._id).lean();
    res.json({ success: true, message: `RazorpayX status: ${payout.status}`, data: { status: fresh.status, payout: fresh.payout } });
  } catch (error) {
    sendError(res, error, 'withdrawal-sync');
  }
};
