const crypto = require('crypto');
const mongoose = require('mongoose');
const SellerWallet = require('../models/SellerWallet');
const WalletTransaction = require('../models/WalletTransaction');
const AuditLog = require('../models/AuditLog');

/**
 * The only code that changes seller balances. Every movement:
 *   - runs inside a MongoDB transaction together with the ledger row,
 *   - is guarded so no bucket can go negative (the update matches only when
 *     the source bucket holds enough),
 *   - carries an idempotency key, so replaying the same event is a no-op that
 *     returns the original ledger row.
 */

const BUCKETS = ['locked', 'available', 'reserved', 'withdrawn'];
const FIELD = { locked: 'lockedPaise', available: 'availablePaise', reserved: 'reservedPaise', withdrawn: 'withdrawnPaise' };

/** How each ledger type moves money between buckets, per paisa. */
const MOVES = {
  product_credit_locked: { locked: 1 },
  product_credit_released: { locked: -1, available: 1 },
  product_credit_reversed: { locked: -1 },
  withdrawal_reserved: { available: -1, reserved: 1 },
  withdrawal_released: { reserved: -1, available: 1 },
  withdrawal_paid: { reserved: -1, withdrawn: 1 },
};

class WalletError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function newId(prefix) {
  const stamp = Date.now().toString(36).toUpperCase();
  return `${prefix}-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function emptyBalances() {
  return { locked: 0, available: 0, reserved: 0, withdrawn: 0 };
}

function balancesOf(wallet) {
  if (!wallet) return emptyBalances();
  return {
    locked: wallet.lockedPaise || 0,
    available: wallet.availablePaise || 0,
    reserved: wallet.reservedPaise || 0,
    withdrawn: wallet.withdrawnPaise || 0,
  };
}

/**
 * Run `work(session)` in a transaction, retrying on transient conflicts.
 * The callback must do all its reads and writes through `session`.
 */
async function withTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

/**
 * Apply one ledger movement inside an existing session. Returns
 * `{ txn, replayed }`; `replayed` is true when the idempotency key had already
 * been used, in which case nothing moved.
 */
async function applyMovement(session, {
  sellerId,
  type,
  amountPaise,
  idempotencyKey,
  refs = {},
  remarks = '',
  actorType = 'system',
  actorId = '',
}) {
  const moves = MOVES[type];
  if (!moves) throw new WalletError(`Unknown wallet movement: ${type}`, 500);
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new WalletError('Amount must be a positive whole number of paise');
  }
  if (!idempotencyKey) throw new WalletError('Missing idempotency key', 500);

  const existing = await WalletTransaction.findOne({ idempotencyKey }).session(session);
  if (existing) {
    if (String(existing.sellerId) !== String(sellerId) || existing.type !== type || existing.amountPaise !== amountPaise) {
      throw new WalletError('This operation was already recorded with different details', 409);
    }
    return { txn: existing, replayed: true };
  }

  await SellerWallet.updateOne(
    { sellerId },
    { $setOnInsert: { sellerId } },
    { upsert: true, session }
  );

  const filter = { sellerId };
  const inc = {};
  for (const [bucket, sign] of Object.entries(moves)) {
    const delta = sign * amountPaise;
    inc[FIELD[bucket]] = delta;
    if (delta < 0) filter[FIELD[bucket]] = { $gte: -delta };
  }

  const wallet = await SellerWallet.findOneAndUpdate(
    filter,
    { $inc: inc },
    { session, returnDocument: 'after' }
  );
  if (!wallet) {
    const source = Object.entries(moves).find(([, sign]) => sign < 0)?.[0];
    throw new WalletError(
      source === 'available' ? 'Insufficient available balance' : `Insufficient ${source} balance for this operation`,
      409
    );
  }

  const deltas = emptyBalances();
  for (const [bucket, sign] of Object.entries(moves)) deltas[bucket] = sign * amountPaise;

  const [txn] = await WalletTransaction.create(
    [
      {
        txnId: newId('TXN'),
        sellerId,
        type,
        amountPaise,
        deltas,
        artworkId: refs.artworkId || null,
        taskId: refs.taskId || null,
        reviewId: refs.reviewId || null,
        withdrawalId: refs.withdrawalId || null,
        idempotencyKey,
        remarks,
        actorType,
        actorId: String(actorId || ''),
        balanceAfter: balancesOf(wallet),
      },
    ],
    { session }
  );

  return { txn, replayed: false };
}

/** Write an audit row inside the caller's transaction. */
async function audit(session, entry) {
  await AuditLog.create([{ ...entry, entityId: String(entry.entityId) }], { session });
}

async function getBalances(sellerId) {
  const wallet = await SellerWallet.findOne({ sellerId }).lean();
  return balancesOf(wallet);
}

module.exports = {
  BUCKETS,
  MOVES,
  WalletError,
  newId,
  withTransaction,
  applyMovement,
  audit,
  getBalances,
  balancesOf,
};
