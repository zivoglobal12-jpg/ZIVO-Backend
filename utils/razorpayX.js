/**
 * RazorpayX Payouts: send money from Kalivo's RazorpayX account to a seller's
 * bank account (the normal Razorpay checkout can only collect money).
 *
 * Needs, on the backend:
 *   RAZORPAYX_ACCOUNT_NUMBER  the RazorpayX account to debit (Dashboard → RazorpayX → My Account)
 *   RAZORPAYX_KEY_ID / RAZORPAYX_KEY_SECRET  optional; default to RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET
 * RazorpayX also requires the server's IP to be allow-listed for payouts.
 *
 * Uses the composite payout call (contact + bank account + payout in one
 * request) with an idempotency key, so a retried click never pays twice.
 */

const API = 'https://api.razorpay.com/v1';

function credentials() {
  return {
    keyId: process.env.RAZORPAYX_KEY_ID || process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAYX_KEY_SECRET || process.env.RAZORPAY_KEY_SECRET,
    accountNumber: process.env.RAZORPAYX_ACCOUNT_NUMBER,
  };
}

function configured() {
  const c = credentials();
  return Boolean(c.keyId && c.keySecret && c.accountNumber);
}

function payoutError(message, status = 502) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function call(method, path, body, headers = {}) {
  const { keyId, keySecret } = credentials();
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    throw payoutError(`Could not reach RazorpayX: ${error.message}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Never log bank details; Razorpay's description is enough.
    const description = data?.error?.description || `HTTP ${res.status}`;
    console.error('[razorpayx]', method, path, res.status, data?.error?.code, description);
    throw payoutError(`RazorpayX: ${description}`, res.status === 400 ? 400 : 502);
  }
  return data;
}

/** Statuses after which no more money will move. */
const SETTLED = ['processed'];
const FAILED = ['failed', 'reversed', 'rejected', 'cancelled'];

/**
 * Pay `amountPaise` to a bank account. Returns the RazorpayX payout
 * ({ id, status, utr, mode, ... }); status is usually queued/processing first.
 */
async function createBankPayout({ amountPaise, holderName, accountNumber, ifsc, email, phone, referenceId, narration, idempotencyKey }) {
  if (!configured()) throw payoutError('RazorpayX is not set up on the server (RAZORPAYX_ACCOUNT_NUMBER and keys)', 503);
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 100) throw payoutError('The payout must be at least ₹1', 400);
  // IMPS up to ₹5,00,000; larger transfers go by NEFT.
  const mode = amountPaise <= 5_00_000_00 ? 'IMPS' : 'NEFT';
  const name = String(holderName || '').trim().slice(0, 120);
  return call(
    'POST',
    '/payouts',
    {
      account_number: credentials().accountNumber,
      amount: amountPaise,
      currency: 'INR',
      mode,
      purpose: 'payout',
      queue_if_low_balance: true,
      reference_id: String(referenceId || '').slice(0, 40),
      narration: String(narration || 'Kalivo payout').replace(/[^A-Za-z0-9 ]/g, '').slice(0, 30),
      fund_account: {
        account_type: 'bank_account',
        bank_account: { name: name.padEnd(4, ' ').trim() || 'Seller', ifsc, account_number: accountNumber },
        contact: {
          name: name.slice(0, 50) || 'Kalivo seller',
          ...(email ? { email } : {}),
          ...(phone ? { contact: String(phone).replace(/\D/g, '').slice(-10) } : {}),
          type: 'vendor',
          reference_id: String(referenceId || '').slice(0, 40),
        },
      },
    },
    { 'X-Payout-Idempotency': String(idempotencyKey) }
  );
}

async function fetchPayout(payoutId) {
  if (!configured()) throw payoutError('RazorpayX is not set up on the server', 503);
  return call('GET', `/payouts/${encodeURIComponent(payoutId)}`);
}

module.exports = { configured, createBankPayout, fetchPayout, SETTLED, FAILED };
