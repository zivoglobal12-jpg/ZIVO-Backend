/**
 * Delivery → inspection → wallet → withdrawal workflow.
 *
 * Transactions need a replica set. By default the tests start a throwaway
 * in-memory one (mongodb-memory-server; on Windows that needs the Visual C++
 * runtime). Alternatively point TEST_MONGO_URI at any replica set: the tests
 * then use ONLY the database named by TEST_DB_NAME (default kalivo_ci_test),
 * refuse to run unless that name ends in "_test", and drop it afterwards.
 * MONGO_URI is never read.
 *
 *   npm test
 *   TEST_MONGO_URI="mongodb+srv://…" npm test
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

process.env.BANK_DATA_KEY = crypto.randomBytes(32).toString('hex');
process.env.JWT_SECRET = 'test-secret';

const Seller = require('../models/Seller');
const Artwork = require('../models/Artwork');
const DeliveryPerson = require('../models/DeliveryPerson');
const DeliveryTask = require('../models/DeliveryTask');
const ProductPhysicalReview = require('../models/ProductPhysicalReview');
const SellerWallet = require('../models/SellerWallet');
const WalletTransaction = require('../models/WalletTransaction');
const WithdrawalRequest = require('../models/WithdrawalRequest');
const SellerNotification = require('../models/SellerNotification');
const AuditLog = require('../models/AuditLog');
const StoreSettings = require('../models/StoreSettings');
const { invalidate } = require('../utils/storeSettings');
const pickup = require('../utils/pickupService');
const withdrawals = require('../utils/withdrawalService');
const { getBalances } = require('../utils/walletService');
const { validateBankInput, decrypt } = require('../utils/bankDetails');
const { requireSuperadmin } = require('../middleware/authMiddleware');

let replSet;
const admin = { type: 'admin', id: String(new mongoose.Types.ObjectId()), name: 'admin@kalivo.test' };
const BANK = {
  accountHolder: 'Asha Verma',
  accountNumber: '123456789012',
  confirmAccountNumber: '123456789012',
  ifsc: 'HDFC0001234',
  bankName: 'HDFC Bank',
};
const ADDRESS = { line1: '12 MG Road', city: 'Jaipur', state: 'Rajasthan', pincode: '302001' };

const TEST_DB = process.env.TEST_DB_NAME || 'kalivo_ci_test';

function assertTestDatabase() {
  const name = mongoose.connection.db?.databaseName;
  if (!name || !/_test$/.test(name) || name !== TEST_DB) {
    throw new Error(`Refusing to modify database "${name}": tests only run against a *_test database`);
  }
}

before(async () => {
  if (!/_test$/.test(TEST_DB)) throw new Error('TEST_DB_NAME must end in "_test"');
  if (process.env.TEST_MONGO_URI) {
    await mongoose.connect(process.env.TEST_MONGO_URI, { dbName: TEST_DB, serverSelectionTimeoutMS: 10000 });
  } else {
    const { MongoMemoryReplSet } = require('mongodb-memory-server');
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
      instanceOpts: [{ launchTimeout: 120000 }],
    });
    await mongoose.connect(replSet.getUri(), { dbName: TEST_DB });
  }
  assertTestDatabase();
  // Collections must exist before use inside transactions.
  await Promise.all(
    [Seller, Artwork, DeliveryPerson, DeliveryTask, ProductPhysicalReview, SellerWallet, WalletTransaction, WithdrawalRequest, SellerNotification, AuditLog, StoreSettings].map(
      (m) => m.createCollection().then(() => m.syncIndexes())
    )
  );
});

after(async () => {
  if (mongoose.connection.readyState === 1) {
    assertTestDatabase();
    await mongoose.connection.db.dropDatabase();
  }
  await mongoose.disconnect();
  await replSet?.stop();
});

beforeEach(async () => {
  assertTestDatabase();
  for (const m of [Seller, Artwork, DeliveryPerson, DeliveryTask, ProductPhysicalReview, SellerWallet, WithdrawalRequest, SellerNotification, AuditLog, StoreSettings]) {
    await m.deleteMany({});
  }
  // The ledger blocks deleteMany on purpose; clear it through the driver between tests.
  await WalletTransaction.collection.deleteMany({});
  await StoreSettings.create({ key: 'store', sellerCommissionPercent: 10, minWithdrawalInr: 100, announcementsSeeded: true });
  invalidate();
});

let counter = 0;
async function makeSeller() {
  counter += 1;
  return Seller.create({ name: `Seller ${counter}`, email: `s${counter}@t.test`, phone: `90000000${String(counter).padStart(2, '0')}`, password: 'x' });
}

async function makeArtwork(seller, overrides = {}) {
  return Artwork.create({
    sellerId: seller._id,
    title: 'Monsoon',
    artistName: seller.name,
    category: 'Paintings',
    medium: 'Oil',
    dimensions: '24x36',
    year: '2024',
    price: 50000,
    imageUrl: 'https://img.test/a.jpg',
    status: 'active',
    ...overrides,
  });
}

async function makeCourier(name = 'Ravi') {
  return DeliveryPerson.create({ name, phone: '9876543210' });
}

const courierActor = (p) => ({ type: 'delivery', id: String(p._id), name: p.name });

/** Run a task up to `picked_up` and return it. */
async function collect(seller, courier) {
  const artwork = await makeArtwork(seller);
  const task = await pickup.createTask(admin, { artworkId: artwork._id, deliveryPersonId: courier._id, pickupAddress: ADDRESS });
  const actor = courierActor(courier);
  await pickup.acceptTask(task._id, actor);
  await pickup.markArrived(task._id, actor);
  await pickup.addPickupProof(task._id, actor, { url: 'https://img.test/proof.jpg' });
  await pickup.confirmPickup(task._id, actor);
  return { artwork, task };
}

async function collectAndApprove(seller, courier) {
  const { artwork, task } = await collect(seller, courier);
  await pickup.markDelivered(task._id, courierActor(courier));
  const review = await ProductPhysicalReview.findOne({ taskId: task._id });
  await pickup.approveReview(review._id, admin, { note: 'All good' });
  return { artwork, task, review };
}

const rejects = (promise, pattern) => assert.rejects(promise, (e) => pattern.test(e.message));

/* 1 */ test('admin creates a pickup task for an accepted (active) artwork', async () => {
  const seller = await makeSeller();
  const artwork = await makeArtwork(seller);
  const task = await pickup.createTask(admin, { artworkId: artwork._id, pickupAddress: ADDRESS });
  assert.equal(task.status, 'pending_assignment');
  assert.equal((await Artwork.findById(artwork._id)).acquisition.status, 'pickup_scheduled');
  assert.equal(await SellerNotification.countDocuments({ sellerId: seller._id, kind: 'pickup' }), 1);
});

/* 2 */ test('an artwork cannot have two active pickup tasks', async () => {
  const seller = await makeSeller();
  const artwork = await makeArtwork(seller);
  await pickup.createTask(admin, { artworkId: artwork._id, pickupAddress: ADDRESS });
  await rejects(pickup.createTask(admin, { artworkId: artwork._id, pickupAddress: ADDRESS }), /active pickup task/);
});

/* 3 */ test('artworks whose offer is not accepted cannot be collected', async () => {
  const seller = await makeSeller();
  const artwork = await makeArtwork(seller, { status: 'awaiting_seller_response' });
  await rejects(pickup.createTask(admin, { artworkId: artwork._id, pickupAddress: ADDRESS }), /accepted/);
});

/* 4 */ test('assigning and reassigning record history', async () => {
  const seller = await makeSeller();
  const artwork = await makeArtwork(seller);
  const [a, b] = [await makeCourier('A'), await makeCourier('B')];
  const task = await pickup.createTask(admin, { artworkId: artwork._id, pickupAddress: ADDRESS });
  await pickup.assignTask(task._id, admin, a._id);
  await pickup.acceptTask(task._id, courierActor(a));
  await pickup.assignTask(task._id, admin, b._id);
  const fresh = await DeliveryTask.findById(task._id);
  assert.equal(String(fresh.deliveryPersonId), String(b._id));
  assert.equal(fresh.status, 'assigned');
  assert.equal(fresh.acceptedAt, null);
  assert.deepEqual(fresh.history.map((h) => h.to), ['pending_assignment', 'assigned', 'accepted', 'assigned']);
});

/* 5 */ test('a courier cannot act on a task assigned to someone else', async () => {
  const seller = await makeSeller();
  const artwork = await makeArtwork(seller);
  const [a, b] = [await makeCourier('A'), await makeCourier('B')];
  const task = await pickup.createTask(admin, { artworkId: artwork._id, deliveryPersonId: a._id, pickupAddress: ADDRESS });
  await rejects(pickup.acceptTask(task._id, courierActor(b)), /not assigned to you/);
});

/* 6 */ test('pickup cannot be confirmed without a proof photo or out of order', async () => {
  const seller = await makeSeller();
  const artwork = await makeArtwork(seller);
  const c = await makeCourier();
  const task = await pickup.createTask(admin, { artworkId: artwork._id, deliveryPersonId: c._id, pickupAddress: ADDRESS });
  await rejects(pickup.confirmPickup(task._id, courierActor(c)), /cannot move/);
  await pickup.acceptTask(task._id, courierActor(c));
  await pickup.markArrived(task._id, courierActor(c));
  await rejects(pickup.confirmPickup(task._id, courierActor(c)), /pickup photo/);
});

/* 7 */ test('confirming pickup locks price minus commission, exactly once', async () => {
  const seller = await makeSeller();
  const c = await makeCourier();
  const { task } = await collect(seller, c);
  await pickup.confirmPickup(task._id, courierActor(c)); // repeated call
  const b = await getBalances(seller._id);
  assert.equal(b.locked, 4500000); // ₹50,000 − 10% = ₹45,000 = 4,500,000 paise
  assert.equal(b.available, 0);
  assert.equal(await WalletTransaction.countDocuments({ sellerId: seller._id, type: 'product_credit_locked' }), 1);
});

/* 8 */ test('cancellation needs a reason and is refused after pickup', async () => {
  const seller = await makeSeller();
  const artwork = await makeArtwork(seller);
  const t1 = await pickup.createTask(admin, { artworkId: artwork._id, pickupAddress: ADDRESS });
  await rejects(pickup.cancelTask(t1._id, admin, ''), /reason/);
  await pickup.cancelTask(t1._id, admin, 'Seller unavailable');
  assert.equal((await Artwork.findById(artwork._id)).acquisition.status, 'none');
  // A cancelled task frees the artwork for a new one.
  await pickup.createTask(admin, { artworkId: artwork._id, pickupAddress: ADDRESS });

  const c = await makeCourier();
  const { task } = await collect(seller, c);
  await rejects(pickup.cancelTask(task._id, admin, 'Too late now'), /cannot move/);
});

/* 9 */ test('delivery opens a physical review awaiting inspection', async () => {
  const seller = await makeSeller();
  const c = await makeCourier();
  const { task, artwork } = await collect(seller, c);
  await pickup.markDelivered(task._id, courierActor(c));
  const review = await ProductPhysicalReview.findOne({ taskId: task._id });
  assert.equal(review.status, 'awaiting_review');
  assert.equal(review.amountPaise, 4500000);
  assert.equal((await Artwork.findById(artwork._id)).acquisition.status, 'awaiting_review');
});

/* 10 */ test('approval moves the locked credit to available, and a repeat changes nothing', async () => {
  const seller = await makeSeller();
  const c = await makeCourier();
  const { review } = await collectAndApprove(seller, c);
  await pickup.approveReview(review._id, admin, {});
  const b = await getBalances(seller._id);
  assert.deepEqual(b, { locked: 0, available: 4500000, reserved: 0, withdrawn: 0 });
  assert.equal(await WalletTransaction.countDocuments({ type: 'product_credit_released' }), 1);
});

/* 11 */ test('rejection needs a reason, reverses the credit and delists the artwork', async () => {
  const seller = await makeSeller();
  const c = await makeCourier();
  const { task, artwork } = await collect(seller, c);
  await pickup.markDelivered(task._id, courierActor(c));
  const review = await ProductPhysicalReview.findOne({ taskId: task._id });
  await rejects(pickup.rejectReview(review._id, admin, { reason: '' }), /reason/);
  await pickup.rejectReview(review._id, admin, { reason: 'Canvas is torn', nextStep: 'return_to_seller' });
  assert.deepEqual(await getBalances(seller._id), { locked: 0, available: 0, reserved: 0, withdrawn: 0 });
  assert.equal((await Artwork.findById(artwork._id)).status, 'rejected');
  await rejects(pickup.approveReview(review._id, admin, {}), /still open/);
});

/* 12 */ test('a rejected artwork can be collected again only when resubmission is allowed', async () => {
  const seller = await makeSeller();
  const c = await makeCourier();
  const { task, artwork } = await collect(seller, c);
  await pickup.markDelivered(task._id, courierActor(c));
  const review = await ProductPhysicalReview.findOne({ taskId: task._id });
  await pickup.rejectReview(review._id, admin, { reason: 'Needs reframing', nextStep: 'resubmission_allowed' });
  const second = await pickup.createTask(admin, { artworkId: artwork._id, pickupAddress: ADDRESS });
  assert.equal(second.status, 'pending_assignment');
});

/* 13 */ test('withdrawal below the minimum or above the available balance is refused', async () => {
  const seller = await makeSeller();
  await rejects(withdrawals.createRequest(seller, { ...BANK, amount: '50' }), /minimum/);
  await rejects(withdrawals.createRequest(seller, { ...BANK, amount: '500' }), /Insufficient available/);
  assert.equal(await WithdrawalRequest.countDocuments(), 0);
});

/* 14 */ test('a withdrawal reserves the amount and returns the agreed message', async () => {
  const seller = await makeSeller();
  await collectAndApprove(seller, await makeCourier());
  const { request, message } = await withdrawals.createRequest(seller, { ...BANK, amount: '10000.50' });
  assert.equal(message, withdrawals.SUCCESS_MESSAGE);
  assert.match(message, /24–48 hours/);
  assert.equal(request.status, 'pending');
  assert.equal(request.amountPaise, 1000050);
  assert.deepEqual(await getBalances(seller._id), { locked: 0, available: 3499950, reserved: 1000050, withdrawn: 0 });
});

/* 15 */ test('bank details are validated, encrypted at rest and masked', async () => {
  assert.match(validateBankInput({ ...BANK, ifsc: 'HDFC1234' }).error, /IFSC/);
  assert.match(validateBankInput({ ...BANK, confirmAccountNumber: '999' }).error, /match/);
  const seller = await makeSeller();
  await collectAndApprove(seller, await makeCourier());
  const { request } = await withdrawals.createRequest(seller, { ...BANK, amount: '1000' });
  const raw = await WithdrawalRequest.collection.findOne({ _id: request._id });
  assert.ok(!JSON.stringify(raw).includes(BANK.accountNumber), 'plain account number must not be stored');
  assert.equal(raw.bank.accountLast4, '9012');
  assert.equal(decrypt(raw.bank.accountNumberEncrypted), BANK.accountNumber);
});

/* 16 */ test('two simultaneous withdrawals cannot both reserve the same money', async () => {
  const seller = await makeSeller();
  await collectAndApprove(seller, await makeCourier()); // ₹45,000 available
  const results = await Promise.allSettled([
    withdrawals.createRequest(seller, { ...BANK, amount: '40000' }),
    withdrawals.createRequest(seller, { ...BANK, amount: '40000' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const b = await getBalances(seller._id);
  assert.equal(b.reserved, 4000000);
  assert.equal(b.available, 500000);
});

/* 17 */ test('a repeated Idempotency-Key returns the first request instead of a second one', async () => {
  const seller = await makeSeller();
  await collectAndApprove(seller, await makeCourier());
  const first = await withdrawals.createRequest(seller, { ...BANK, amount: '1000' }, 'tap-1');
  const again = await withdrawals.createRequest(seller, { ...BANK, amount: '1000' }, 'tap-1');
  assert.equal(String(first.request._id), String(again.request._id));
  assert.equal(again.replayed, true);
  assert.equal((await getBalances(seller._id)).reserved, 100000);
});

/* 18 */ test('rejecting a withdrawal needs a reason and releases the reservation', async () => {
  const seller = await makeSeller();
  await collectAndApprove(seller, await makeCourier());
  const { request } = await withdrawals.createRequest(seller, { ...BANK, amount: '1000' });
  await rejects(withdrawals.transition(request._id, 'rejected', admin, {}), /reason/);
  await withdrawals.transition(request._id, 'rejected', admin, { reason: 'Account name mismatch' });
  assert.deepEqual(await getBalances(seller._id), { locked: 0, available: 4500000, reserved: 0, withdrawn: 0 });
});

/* 19 */ test('paid requires approval and a payment reference, and is final', async () => {
  const seller = await makeSeller();
  await collectAndApprove(seller, await makeCourier());
  const { request } = await withdrawals.createRequest(seller, { ...BANK, amount: '1000' });
  await rejects(withdrawals.transition(request._id, 'paid', admin, { paymentReference: 'UTR123456' }), /cannot be marked paid/);
  await withdrawals.transition(request._id, 'under_review', admin, {});
  await withdrawals.transition(request._id, 'approved', admin, {});
  await rejects(withdrawals.transition(request._id, 'paid', admin, {}), /reference/);
  await withdrawals.transition(request._id, 'paid', admin, { paymentReference: 'UTR123456' });
  assert.deepEqual(await getBalances(seller._id), { locked: 0, available: 4400000, reserved: 0, withdrawn: 100000 });
  // A paid withdrawal is never silently reversed.
  await rejects(withdrawals.transition(request._id, 'failed', admin, { reason: 'Bank says it bounced', confirmNoTransfer: true }), /cannot be marked failed/);
  await rejects(withdrawals.transition(request._id, 'rejected', admin, { reason: 'changed mind' }), /cannot be marked rejected/);
});

/* 20 */ test('failed releases funds only after the admin confirms nothing was transferred', async () => {
  const seller = await makeSeller();
  await collectAndApprove(seller, await makeCourier());
  const { request } = await withdrawals.createRequest(seller, { ...BANK, amount: '1000' });
  await withdrawals.transition(request._id, 'approved', admin, {});
  await withdrawals.transition(request._id, 'processing', admin, {});
  await rejects(withdrawals.transition(request._id, 'failed', admin, { reason: 'Bank bounced it' }), /Confirm/);
  await withdrawals.transition(request._id, 'failed', admin, { reason: 'Bank bounced it', confirmNoTransfer: true });
  assert.equal((await getBalances(seller._id)).available, 4500000);
});

/* 21 */ test('a seller cannot open a second withdrawal while one is in progress, but can cancel a pending one', async () => {
  const seller = await makeSeller();
  await collectAndApprove(seller, await makeCourier());
  const { request } = await withdrawals.createRequest(seller, { ...BANK, amount: '1000' });
  await rejects(withdrawals.createRequest(seller, { ...BANK, amount: '1000' }), /in progress/);
  const sellerActor = { type: 'seller', id: String(seller._id), name: seller.name };
  const other = { type: 'seller', id: String(new mongoose.Types.ObjectId()), name: 'x' };
  await rejects(withdrawals.transition(request._id, 'cancelled', other, {}), /not found/);
  await withdrawals.transition(request._id, 'cancelled', sellerActor, {});
  assert.equal((await getBalances(seller._id)).reserved, 0);
});

/* 22 */ test('the ledger is append-only and every movement is audited', async () => {
  const seller = await makeSeller();
  await collectAndApprove(seller, await makeCourier());
  await assert.rejects(WalletTransaction.deleteMany({}), /append-only/);
  await assert.rejects(WalletTransaction.updateOne({}, { $set: { amountPaise: 1 } }), /append-only/);
  const rows = await WalletTransaction.find({ sellerId: seller._id }).sort({ createdAt: 1 });
  assert.deepEqual(rows.map((r) => r.type), ['product_credit_locked', 'product_credit_released']);
  // Ledger and wallet agree.
  const sum = rows.reduce((acc, r) => ({ locked: acc.locked + r.deltas.locked, available: acc.available + r.deltas.available }), { locked: 0, available: 0 });
  const b = await getBalances(seller._id);
  assert.equal(sum.locked, b.locked);
  assert.equal(sum.available, b.available);
  assert.ok((await AuditLog.countDocuments({ entityType: 'DeliveryTask' })) >= 5);
  assert.ok((await AuditLog.countDocuments({ entityType: 'ProductPhysicalReview', action: 'approve' })) === 1);
});

/* 23 */ test('only the main admin passes the operations guard', async () => {
  const run = (role) => {
    let status = 200;
    let nexted = false;
    const res = { status(code) { status = code; return this; }, json() { return this; } };
    requireSuperadmin({ admin: { role } }, res, () => { nexted = true; });
    return { status, nexted };
  };
  assert.deepEqual(run('buyer_admin'), { status: 403, nexted: false });
  assert.deepEqual(run('superadmin'), { status: 200, nexted: true });
});
