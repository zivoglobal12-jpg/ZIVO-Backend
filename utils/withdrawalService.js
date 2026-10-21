const mongoose = require('mongoose');
const WithdrawalRequest = require('../models/WithdrawalRequest');
const SellerNotification = require('../models/SellerNotification');
const { getStoreSettings } = require('./storeSettings');
const { rupeesToPaise, paiseToRupees } = require('./money');
const { validateBankInput, sealBank } = require('./bankDetails');
const { WalletError, newId, withTransaction, applyMovement, audit } = require('./walletService');

/**
 * Seller withdrawals. Money never leaves through this code: an admin pays the
 * seller outside Kalivo (bank transfer) and then records it here with the
 * bank reference. Until then the amount sits in the seller's `reserved`
 * bucket, so it cannot be spent twice.
 */

const OPEN_STATUSES = ['pending', 'under_review', 'approved', 'processing'];
const SUCCESS_MESSAGE =
  'Your withdrawal request has been submitted successfully. Please allow 24–48 hours for processing. You can track the status of your request in your wallet.';
const HOURS = 60 * 60 * 1000;

function fail(message, status = 400) {
  return new WalletError(message, status);
}

function rupees(paise) {
  return `₹${paiseToRupees(paise).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/** Limits the seller app shows and the server enforces, in paise. */
async function getLimits() {
  const settings = await getStoreSettings();
  return {
    // No minimum: a seller may withdraw any amount of their available balance.
    minPaise: 1,
    maxPaise: rupeesToPaise(settings.maxWithdrawalInr || 0) || 0,
    feePaise: rupeesToPaise(settings.withdrawalFeeInr || 0) || 0,
  };
}

function parseAmount(value) {
  const text = String(value ?? '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw fail('Enter the amount in rupees, with at most 2 decimals');
  const paise = rupeesToPaise(text);
  if (!Number.isSafeInteger(paise) || paise <= 0) throw fail('Enter an amount greater than zero');
  return paise;
}

async function createRequest(seller, body = {}, clientKey = '') {
  const amountPaise = parseAmount(body.amount);
  const { minPaise, maxPaise, feePaise } = await getLimits();
  if (amountPaise < minPaise) throw fail('Enter an amount greater than zero');
  if (maxPaise && amountPaise > maxPaise) throw fail(`The maximum withdrawal is ${rupees(maxPaise)}`);
  if (feePaise >= amountPaise) throw fail(`The amount must be more than the ${rupees(feePaise)} fee`);

  const checked = validateBankInput(body);
  if (checked.error) throw fail(checked.error);
  const bank = sealBank(checked.value); // throws 503 when encryption is not configured
  const key = String(clientKey || '').trim().slice(0, 100) || undefined;

  if (key) {
    const earlier = await WithdrawalRequest.findOne({ sellerId: seller._id, clientKey: key });
    if (earlier) return { request: earlier, replayed: true, message: SUCCESS_MESSAGE };
  }

  try {
    const request = await withTransaction(async (session) => {
      const open = await WithdrawalRequest.findOne({ sellerId: seller._id, status: { $in: OPEN_STATUSES } }).session(session);
      if (open) throw fail(`You already have a withdrawal in progress (${open.requestNumber}). Wait for it to finish first.`, 409);

      const _id = new mongoose.Types.ObjectId();
      // Reserve first: this fails cleanly when the balance is short.
      await applyMovement(session, {
        sellerId: seller._id,
        type: 'withdrawal_reserved',
        amountPaise,
        idempotencyKey: `withdrawal-reserve:${_id}`,
        refs: { withdrawalId: _id },
        remarks: 'Withdrawal requested',
        actorType: 'seller',
        actorId: String(seller._id),
      });
      const [created] = await WithdrawalRequest.create(
        [
          {
            _id,
            requestNumber: newId('WD'),
            sellerId: seller._id,
            amountPaise,
            feePaise,
            status: 'pending',
            bank,
            clientKey: key,
            sellerRemarks: String(body.remarks || '').trim().slice(0, 500),
            expectedBy: new Date(Date.now() + 48 * HOURS),
            history: [{ from: '', to: 'pending', actorType: 'seller', actorId: String(seller._id), note: 'Requested', at: new Date() }],
          },
        ],
        { session }
      );
      await audit(session, {
        entityType: 'WithdrawalRequest',
        entityId: created._id,
        action: 'create',
        toStatus: 'pending',
        actorType: 'seller',
        actorId: String(seller._id),
        actorName: seller.name,
        meta: { amountPaise, feePaise, accountLast4: bank.accountLast4 },
      });
      return created;
    });

    await SellerNotification.notify(seller._id, {
      kind: 'withdrawal',
      title: 'Withdrawal requested',
      body: `Your request ${request.requestNumber} for ${rupees(amountPaise)} to account ending ${bank.accountLast4} was received.`,
    });
    return { request, replayed: false, message: SUCCESS_MESSAGE };
  } catch (error) {
    // A simultaneous duplicate with the same Idempotency-Key lost the race.
    if (error?.code === 11000 && key) {
      const earlier = await WithdrawalRequest.findOne({ sellerId: seller._id, clientKey: key });
      if (earlier) return { request: earlier, replayed: true, message: SUCCESS_MESSAGE };
    }
    throw error;
  }
}

/**
 * Move a request to `to`. Releasing or paying the reservation happens in the
 * same transaction as the status change.
 */
async function transition(requestId, to, actor, body = {}) {
  if (!mongoose.isValidObjectId(requestId)) throw fail('Withdrawal request not found', 404);
  const note = String(body.remarks || body.reason || '').trim();
  const reference = String(body.paymentReference || '').trim();

  if (to === 'rejected' && note.length < 5) throw fail('Give the seller a reason for the rejection');
  if (to === 'paid' && !/^[A-Za-z0-9\-/ ]{6,40}$/.test(reference)) {
    throw fail('Enter the bank / UTR reference of the completed transfer');
  }
  if (to === 'failed') {
    if (note.length < 5) throw fail('Describe why the transfer failed');
    if (body.confirmNoTransfer !== true) {
      throw fail('Confirm that no money reached the seller before releasing the funds back to their wallet');
    }
  }

  const result = await withTransaction(async (session) => {
    const request = await WithdrawalRequest.findById(requestId).session(session);
    if (!request) throw fail('Withdrawal request not found', 404);
    if (actor.type === 'seller' && String(request.sellerId) !== String(actor.id)) {
      throw fail('Withdrawal request not found', 404);
    }
    const from = request.status;
    if (from === to) return { request, alreadyDone: true };
    if (!(WithdrawalRequest.FLOW[from] || []).includes(to)) {
      throw fail(`A ${from.replace(/_/g, ' ')} withdrawal cannot be marked ${to.replace(/_/g, ' ')}`, 409);
    }

    const now = new Date();
    const refs = { withdrawalId: request._id };
    const by = { actorType: actor.type, actorId: String(actor.id || '') };

    if (to === 'under_review') request.reviewedAt = now;
    if (to === 'approved') {
      request.approvedAt = now;
      request.approvedBy = actor.name || '';
    }
    if (to === 'processing') request.settlementStatus = 'initiated';
    if (to === 'paid') {
      await applyMovement(session, {
        sellerId: request.sellerId,
        type: 'withdrawal_paid',
        amountPaise: request.amountPaise,
        idempotencyKey: `withdrawal-paid:${request._id}`,
        refs,
        remarks: `Paid, reference ${reference}`,
        ...by,
      });
      request.paymentReference = reference;
      request.settlementStatus = 'settled';
      request.paidAt = now;
      request.paidBy = actor.name || '';
      request.closedAt = now;
    }
    if (['rejected', 'failed', 'cancelled'].includes(to)) {
      await applyMovement(session, {
        sellerId: request.sellerId,
        type: 'withdrawal_released',
        amountPaise: request.amountPaise,
        idempotencyKey: `withdrawal-release:${request._id}`,
        refs,
        remarks: `Withdrawal ${to}${note ? `: ${note}` : ''}`,
        ...by,
      });
      request.closedAt = now;
      if (to === 'failed') {
        request.failureReason = note;
        request.settlementStatus = 'failed';
      }
    }
    if (note && actor.type === 'admin') request.adminRemarks = note;
    request.history.push({ from, to, ...by, note: to === 'paid' ? `Reference ${reference}` : note, at: now });
    request.status = to;
    await request.save({ session });
    await audit(session, {
      entityType: 'WithdrawalRequest',
      entityId: request._id,
      action: to,
      fromStatus: from,
      toStatus: to,
      ...by,
      actorName: actor.name || '',
      reason: note,
      meta: to === 'paid' ? { paymentReference: reference } : null,
    });
    return { request };
  });

  if (!result.alreadyDone) {
    const r = result.request;
    const messages = {
      under_review: ['Withdrawal under review', `Your withdrawal ${r.requestNumber} is being reviewed.`],
      approved: ['Withdrawal approved', `Your withdrawal ${r.requestNumber} for ${rupees(r.amountPaise)} was approved and will be paid soon.`],
      processing: ['Withdrawal processing', `The transfer for ${r.requestNumber} has been initiated.`],
      paid: ['Withdrawal paid', `${rupees(r.amountPaise - r.feePaise)} was sent to your account ending ${r.bank.accountLast4}. Reference: ${r.paymentReference}.`],
      rejected: ['Withdrawal rejected', `Your withdrawal ${r.requestNumber} was rejected: ${note}. The amount is back in your available balance.`],
      failed: ['Withdrawal failed', `The transfer for ${r.requestNumber} failed: ${note}. The amount is back in your available balance.`],
      cancelled: ['Withdrawal cancelled', `You cancelled ${r.requestNumber}. The amount is back in your available balance.`],
    };
    const [title, body] = messages[to] || [];
    if (title) await SellerNotification.notify(r.sellerId, { kind: 'withdrawal', title, body });
  }
  return result.request;
}

module.exports = { OPEN_STATUSES, SUCCESS_MESSAGE, getLimits, createRequest, transition };
