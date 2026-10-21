const mongoose = require('mongoose');
const Seller = require('../models/Seller');
const WithdrawalRequest = require('../models/WithdrawalRequest');
const WalletTransaction = require('../models/WalletTransaction');
const AuditLog = require('../models/AuditLog');
const withdrawals = require('../utils/withdrawalService');
const { getBalances } = require('../utils/walletService');
const { publicBank, decrypt } = require('../utils/bankDetails');
const { sendError, adminActor, paging, escapeRegex, rupees } = require('./opsShared');

/** Admin → Withdrawal Requests. Mounted at /api/admin/withdrawals. */

function serializeRequest(r, seller) {
  return {
    id: String(r._id),
    requestNumber: r.requestNumber,
    sellerId: String(r.sellerId?._id || r.sellerId),
    seller: seller ? { name: seller.name, phone: seller.phone, email: seller.email } : null,
    amount: rupees(r.amountPaise),
    fee: rupees(r.feePaise || 0),
    payable: rupees(r.amountPaise - (r.feePaise || 0)),
    status: r.status,
    settlementStatus: r.settlementStatus,
    bank: publicBank(r.bank),
    sellerRemarks: r.sellerRemarks,
    adminRemarks: r.adminRemarks,
    paymentReference: r.paymentReference,
    payout: r.payout?.payoutId
      ? { provider: r.payout.provider, payoutId: r.payout.payoutId, status: r.payout.status, utr: r.payout.utr || '', mode: r.payout.mode, failureReason: r.payout.failureReason || '', initiatedAt: r.payout.initiatedAt, lastSyncedAt: r.payout.lastSyncedAt }
      : null,
    failureReason: r.failureReason,
    expectedBy: r.expectedBy,
    history: r.history || [],
    createdAt: r.createdAt,
    approvedAt: r.approvedAt,
    paidAt: r.paidAt,
    closedAt: r.closedAt,
  };
}

exports.serializeRequest = serializeRequest;

exports.getSummary = async (req, res) => {
  try {
    const rows = await WithdrawalRequest.aggregate([{ $group: { _id: '$status', n: { $sum: 1 }, paise: { $sum: '$amountPaise' } } }]);
    const by = Object.fromEntries(rows.map((r) => [r._id, r]));
    const pick = (s) => ({ count: by[s]?.n || 0, amount: rupees(by[s]?.paise || 0) });
    res.json({
      success: true,
      data: {
        pending: pick('pending'),
        underReview: pick('under_review'),
        approved: pick('approved'),
        processing: pick('processing'),
        paid: pick('paid'),
        rejected: pick('rejected'),
        failed: pick('failed'),
        cancelled: pick('cancelled'),
      },
    });
  } catch (error) {
    sendError(res, error, 'withdrawal-summary');
  }
};

exports.listRequests = async (req, res) => {
  try {
    const { page, limit, skip } = paging(req.query);
    const filter = {};
    if (req.query.status === 'open') filter.status = { $in: withdrawals.OPEN_STATUSES };
    else if (WithdrawalRequest.STATUSES.includes(req.query.status)) filter.status = req.query.status;
    const q = String(req.query.search || '').trim();
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      const sellerIds = await Seller.find({ $or: [{ name: rx }, { phone: rx }, { email: rx }] }).distinct('_id');
      filter.$or = [{ requestNumber: rx }, { sellerId: { $in: sellerIds } }];
    }
    const [rows, total] = await Promise.all([
      WithdrawalRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('sellerId', 'name phone email').lean(),
      WithdrawalRequest.countDocuments(filter),
    ]);
    res.json({
      success: true,
      data: rows.map((r) => serializeRequest(r, r.sellerId)),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    sendError(res, error, 'withdrawal-list');
  }
};

exports.getRequest = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Not found' });
    const r = await WithdrawalRequest.findById(req.params.id).populate('sellerId', 'name phone email').lean();
    if (!r) return res.status(404).json({ success: false, message: 'Not found' });
    const [balances, ledger, audit] = await Promise.all([
      getBalances(r.sellerId._id),
      WalletTransaction.find({ withdrawalId: r._id }).sort({ createdAt: 1 }).lean(),
      AuditLog.find({ entityType: 'WithdrawalRequest', entityId: String(r._id) }).sort({ createdAt: 1 }).lean(),
    ]);
    res.json({
      success: true,
      data: {
        ...serializeRequest(r, r.sellerId),
        sellerBalances: Object.fromEntries(Object.entries(balances).map(([k, v]) => [k, rupees(v)])),
        ledger: ledger.map((t) => ({ txnId: t.txnId, type: t.type, amount: rupees(t.amountPaise), remarks: t.remarks, createdAt: t.createdAt })),
        audit,
      },
    });
  } catch (error) {
    sendError(res, error, 'withdrawal-get');
  }
};

/**
 * The full account number, for the admin making the transfer. Shown only on
 * request and every reveal is audited.
 */
exports.revealBank = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Not found' });
    const r = await WithdrawalRequest.findById(req.params.id).select('bank status').lean();
    if (!r) return res.status(404).json({ success: false, message: 'Not found' });
    if (!['approved', 'processing'].includes(r.status)) {
      return res.status(409).json({ success: false, message: 'Bank details can be revealed only for approved withdrawals' });
    }
    const actor = adminActor(req);
    await AuditLog.create({
      entityType: 'WithdrawalRequest',
      entityId: String(r._id),
      action: 'bank_details_viewed',
      actorType: 'admin',
      actorId: actor.id,
      actorName: actor.name,
    });
    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      data: {
        accountHolder: r.bank.accountHolder,
        accountNumber: decrypt(r.bank.accountNumberEncrypted),
        ifsc: r.bank.ifsc,
        bankName: r.bank.bankName,
      },
    });
  } catch (error) {
    sendError(res, error, 'withdrawal-reveal');
  }
};

const ACTIONS = {
  review: 'under_review',
  approve: 'approved',
  processing: 'processing',
  paid: 'paid',
  reject: 'rejected',
  failed: 'failed',
};

exports.act = async (req, res) => {
  try {
    const to = ACTIONS[req.params.action];
    if (!to) return res.status(404).json({ success: false, message: 'Unknown action' });
    const r = await withdrawals.transition(req.params.id, to, adminActor(req), req.body || {});
    const seller = await Seller.findById(r.sellerId).select('name phone email').lean();
    res.json({ success: true, message: `Withdrawal ${to.replace('_', ' ')}`, data: serializeRequest(r.toObject(), seller) });
  } catch (error) {
    sendError(res, error, 'withdrawal-act');
  }
};
