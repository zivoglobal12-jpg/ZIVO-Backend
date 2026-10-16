const mongoose = require('mongoose');
const Artwork = require('../models/Artwork');
const DeliveryTask = require('../models/DeliveryTask');
const ProductPhysicalReview = require('../models/ProductPhysicalReview');
const WalletTransaction = require('../models/WalletTransaction');
const WithdrawalRequest = require('../models/WithdrawalRequest');
const SellerNotification = require('../models/SellerNotification');
const { getBalances } = require('../utils/walletService');
const withdrawals = require('../utils/withdrawalService');
const { publicBank, isConfigured: bankEncryptionReady, IFSC } = require('../utils/bankDetails');
const { sendError, paging, rupees } = require('./opsShared');

/**
 * The seller's wallet, withdrawals and notifications. Mounted under
 * /api/seller-auth behind protectSeller; every query is scoped to req.seller.
 */

const CATEGORY_TYPES = {
  pending: ['product_credit_locked'],
  approved: ['product_credit_released'],
  reversed: ['product_credit_reversed'],
  withdrawals: ['withdrawal_reserved', 'withdrawal_paid', 'withdrawal_released'],
  adjustments: ['adjustment'],
};

const TYPE_LABELS = {
  product_credit_locked: 'Credit held — awaiting inspection',
  product_credit_released: 'Credit approved',
  product_credit_reversed: 'Credit reversed — rejected at inspection',
  withdrawal_reserved: 'Withdrawal requested',
  withdrawal_released: 'Withdrawal returned to balance',
  withdrawal_paid: 'Withdrawal paid',
  adjustment: 'Adjustment',
};

function serializeTxn(t, titles) {
  return {
    id: t.txnId,
    type: t.type,
    label: TYPE_LABELS[t.type] || t.type,
    amount: rupees(t.amountPaise),
    // Signed effect on what the seller owns (locked + available + reserved).
    direction: t.type === 'product_credit_locked' ? 'in' : t.type === 'product_credit_reversed' || t.type === 'withdrawal_paid' ? 'out' : 'move',
    artworkTitle: t.artworkId ? titles[String(t.artworkId)] || '' : '',
    taskId: t.taskId ? String(t.taskId) : null,
    withdrawalId: t.withdrawalId ? String(t.withdrawalId) : null,
    remarks: t.remarks,
    createdAt: t.createdAt,
  };
}

function serializeWithdrawal(r) {
  return {
    id: String(r._id),
    requestNumber: r.requestNumber,
    amount: rupees(r.amountPaise),
    fee: rupees(r.feePaise || 0),
    payable: rupees(r.amountPaise - (r.feePaise || 0)),
    status: r.status,
    bank: publicBank(r.bank),
    remarks: r.sellerRemarks,
    adminRemarks: r.adminRemarks,
    paymentReference: r.paymentReference,
    failureReason: r.failureReason,
    expectedBy: r.expectedBy,
    history: (r.history || []).map((h) => ({ to: h.to, note: h.note, at: h.at })),
    createdAt: r.createdAt,
    paidAt: r.paidAt,
  };
}

async function artworkTitles(rows) {
  const ids = [...new Set(rows.filter((r) => r.artworkId).map((r) => String(r.artworkId)))];
  if (!ids.length) return {};
  const arts = await Artwork.find({ _id: { $in: ids } }).select('title').lean();
  return Object.fromEntries(arts.map((a) => [String(a._id), a.title]));
}

exports.getWallet = async (req, res) => {
  try {
    const sellerId = req.seller._id;
    const [balances, limits, recent, openWithdrawal, pendingItems] = await Promise.all([
      getBalances(sellerId),
      withdrawals.getLimits(),
      WalletTransaction.find({ sellerId }).sort({ createdAt: -1 }).limit(8).lean(),
      WithdrawalRequest.findOne({ sellerId, status: { $in: withdrawals.OPEN_STATUSES } }).sort({ createdAt: -1 }).lean(),
      ProductPhysicalReview.find({ sellerId, status: { $in: ['awaiting_review', 'under_inspection'] } })
        .select('artworkId status amountPaise createdAt')
        .lean(),
    ]);
    const inTransit = await DeliveryTask.find({ sellerId, status: 'picked_up' }).select('artworkSnapshot creditPaise pickedUpAt').lean();
    const titles = await artworkTitles([...recent, ...pendingItems]);
    const lastBank = await WithdrawalRequest.findOne({ sellerId }).sort({ createdAt: -1 }).select('bank').lean();

    res.json({
      success: true,
      data: {
        currency: 'INR',
        balances: {
          locked: rupees(balances.locked),
          available: rupees(balances.available),
          reserved: rupees(balances.reserved),
          withdrawn: rupees(balances.withdrawn),
        },
        limits: {
          min: rupees(limits.minPaise),
          max: limits.maxPaise ? rupees(limits.maxPaise) : null,
          fee: rupees(limits.feePaise),
        },
        canWithdraw: !openWithdrawal && balances.available >= limits.minPaise && bankEncryptionReady(),
        withdrawalsEnabled: bankEncryptionReady(),
        openWithdrawal: openWithdrawal ? serializeWithdrawal(openWithdrawal) : null,
        lockedItems: [
          ...inTransit.map((t) => ({
            title: t.artworkSnapshot?.title || '',
            amount: rupees(t.creditPaise || 0),
            stage: 'in_transit',
            label: 'Collected — on its way to inspection',
            since: t.pickedUpAt,
          })),
          ...pendingItems.map((r) => ({
            title: titles[String(r.artworkId)] || '',
            amount: rupees(r.amountPaise),
            stage: r.status,
            label: r.status === 'under_inspection' ? 'Being inspected' : 'Waiting for inspection',
            since: r.createdAt,
          })),
        ],
        lastBank: lastBank ? publicBank(lastBank.bank) : null,
        recent: recent.map((t) => serializeTxn(t, titles)),
      },
    });
  } catch (error) {
    sendError(res, error, 'seller-wallet');
  }
};

exports.listTransactions = async (req, res) => {
  try {
    const { page, limit, skip } = paging(req.query, { defaultLimit: 25 });
    const filter = { sellerId: req.seller._id };
    if (CATEGORY_TYPES[req.query.category]) filter.type = { $in: CATEGORY_TYPES[req.query.category] };
    const [rows, total] = await Promise.all([
      WalletTransaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      WalletTransaction.countDocuments(filter),
    ]);
    const titles = await artworkTitles(rows);
    res.json({ success: true, data: rows.map((t) => serializeTxn(t, titles)), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    sendError(res, error, 'seller-transactions');
  }
};

exports.listWithdrawals = async (req, res) => {
  try {
    const filter = { sellerId: req.seller._id };
    if (req.query.status === 'rejected') filter.status = { $in: ['rejected', 'failed', 'cancelled'] };
    else if (WithdrawalRequest.STATUSES.includes(req.query.status)) filter.status = req.query.status;
    const rows = await WithdrawalRequest.find(filter).sort({ createdAt: -1 }).limit(100).lean();
    res.json({ success: true, data: rows.map(serializeWithdrawal) });
  } catch (error) {
    sendError(res, error, 'seller-withdrawals');
  }
};

exports.getWithdrawal = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Not found' });
    const r = await WithdrawalRequest.findOne({ _id: req.params.id, sellerId: req.seller._id }).lean();
    if (!r) return res.status(404).json({ success: false, message: 'Not found' });
    res.json({ success: true, data: serializeWithdrawal(r) });
  } catch (error) {
    sendError(res, error, 'seller-withdrawal');
  }
};

exports.createWithdrawal = async (req, res) => {
  try {
    const { request, replayed, message } = await withdrawals.createRequest(req.seller, req.body || {}, req.get('Idempotency-Key'));
    res.status(replayed ? 200 : 201).json({ success: true, message, data: serializeWithdrawal(request.toObject ? request.toObject() : request) });
  } catch (error) {
    sendError(res, error, 'seller-withdraw');
  }
};

exports.cancelWithdrawal = async (req, res) => {
  try {
    const actor = { type: 'seller', id: String(req.seller._id), name: req.seller.name };
    const r = await withdrawals.transition(req.params.id, 'cancelled', actor, { remarks: 'Cancelled by seller' });
    res.json({ success: true, message: 'Withdrawal cancelled; the amount is back in your available balance', data: serializeWithdrawal(r.toObject()) });
  } catch (error) {
    sendError(res, error, 'seller-withdraw-cancel');
  }
};

/** Field rules the app mirrors, so the form validates the same way the server does. */
exports.getWithdrawalRules = async (req, res) => {
  try {
    const limits = await withdrawals.getLimits();
    res.json({
      success: true,
      data: {
        min: rupees(limits.minPaise),
        max: limits.maxPaise ? rupees(limits.maxPaise) : null,
        fee: rupees(limits.feePaise),
        ifscPattern: IFSC.source,
        accountNumberPattern: '^\\d{9,18}$',
        enabled: bankEncryptionReady(),
      },
    });
  } catch (error) {
    sendError(res, error, 'seller-withdraw-rules');
  }
};

/* ── Notifications ── */

exports.listNotifications = async (req, res) => {
  try {
    const [rows, unread] = await Promise.all([
      SellerNotification.find({ sellerId: req.seller._id }).sort({ createdAt: -1 }).limit(100).lean(),
      SellerNotification.countDocuments({ sellerId: req.seller._id, read: false }),
    ]);
    res.json({
      success: true,
      data: rows.map((n) => ({ id: String(n._id), kind: n.kind, title: n.title, body: n.body, link: n.link, read: n.read, createdAt: n.createdAt })),
      unread,
    });
  } catch (error) {
    sendError(res, error, 'seller-notifications');
  }
};

exports.markNotificationsRead = async (req, res) => {
  try {
    const filter = { sellerId: req.seller._id, read: false };
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((id) => mongoose.isValidObjectId(id)) : null;
    if (ids && ids.length) filter._id = { $in: ids };
    await SellerNotification.updateMany(filter, { $set: { read: true } });
    res.json({ success: true });
  } catch (error) {
    sendError(res, error, 'seller-notifications-read');
  }
};
