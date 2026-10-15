const crypto = require('crypto');
const Razorpay = require('razorpay');
const { getStoreSettings, getUsdToInrRate } = require('./storeSettings');

const SUPPORTED_CURRENCIES = ['INR', 'USD'];

function configurationError(message) {
  const error = new Error(message);
  error.code = 'PAYMENTS_NOT_CONFIGURED';
  return error;
}

let client = null;
let clientKey = '';

function getClient() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    throw configurationError(
      'Payments are unavailable: RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must both be set'
    );
  }
  const fingerprint = `${keyId}:${keySecret}`;
  if (!client || clientKey !== fingerprint) {
    client = new Razorpay({ key_id: keyId, key_secret: keySecret });
    clientKey = fingerprint;
  }
  return client;
}

function getPublicKey() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  if (!keyId) {
    throw configurationError('Payments are unavailable: RAZORPAY_KEY_ID is not set');
  }
  return keyId;
}

function getCheckoutCurrency() {
  const currency = (process.env.RAZORPAY_CURRENCY || 'INR').toUpperCase();
  if (!SUPPORTED_CURRENCIES.includes(currency)) {
    throw configurationError(`RAZORPAY_CURRENCY must be one of ${SUPPORTED_CURRENCIES.join(' or ')}`);
  }
  return currency;
}

/**
 * Listing prices are stored in USD, but a domestic Razorpay account can only
 * charge INR, so the two currencies have to be reconciled at checkout.
 *
 * A missing or non-positive exchange rate throws rather than defaulting: a
 * guessed rate would mischarge a real customer, and the amount presented at
 * checkout is not something the server may invent.
 *
 * Returns `{ currency, amountMinor, fxRate }` where amountMinor is paise for
 * INR and cents for USD, which is what Razorpay's `amount` field expects.
 */
function resolveCharge(amountUsd, rateOverride) {
  const usd = Number(amountUsd);
  if (!Number.isFinite(usd) || usd <= 0) {
    throw configurationError('Checkout amount must be a positive USD figure');
  }

  const currency = getCheckoutCurrency();
  if (currency === 'USD') {
    return { currency, amountMinor: Math.round(usd * 100), fxRate: 1 };
  }

  // The admin's rate (Store settings) wins; the environment is the fallback.
  const fxRate = Number(rateOverride || process.env.USD_TO_INR_RATE);
  if (!Number.isFinite(fxRate) || fxRate <= 0) {
    throw configurationError(
      'Checkout cannot price an INR charge: set the USD → INR rate in SELL admin → Store settings ' +
        '(or USD_TO_INR_RATE in the backend environment), ' +
        'or set RAZORPAY_CURRENCY=USD if your Razorpay account settles cross-border in dollars'
    );
  }

  return { currency, amountMinor: Math.round(usd * fxRate * 100), fxRate };
}

function limitError(amountMinor, currency) {
  const limited = new Error(
    'This piece is above the current online payment limit. Please contact Kalivo to complete this purchase.'
  );
  limited.code = 'AMOUNT_ABOVE_LIMIT';
  limited.amountMinor = amountMinor;
  limited.currency = currency;
  return limited;
}

async function createGatewayOrder({ amountUsd, receipt, notes }) {
  const settings = await getStoreSettings();
  const { currency, amountMinor, fxRate } = resolveCharge(amountUsd, await getUsdToInrRate());
  if (currency === 'INR' && settings.paymentLimitInr > 0 && amountMinor > settings.paymentLimitInr * 100) {
    throw limitError(amountMinor, currency);
  }
  const payload = {
    amount: amountMinor,
    currency,
    receipt,
    notes,
  };
  return getClient()
    .orders.create(payload)
    .then((order) => ({ order, currency, amountMinor, fxRate }))
    .catch((error) => {
      // The account's per-transaction cap is a Razorpay setting, not a bug the
      // buyer can retry past, so it gets its own code and a message they can act on.
      const description = String(error?.error?.description || '');
      if (/amount exceeds maximum/i.test(description)) throw limitError(amountMinor, currency);
      throw error;
    });
}

function fetchGatewayPayment(paymentId) {
  return getClient().payments.fetch(paymentId);
}

function createRefund({ paymentId, amountMinor, currency, reason }) {
  return getClient().refunds.create({
    payment_id: paymentId,
    amount: amountMinor,
    speed: 'normal',
    notes: { reason: reason || 'Order refunded by admin' },
    currency,
  });
}

function hmacHex(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

function safeEqualHex(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** Checkout signature: HMAC-SHA256 of `${order_id}|${payment_id}` with the API secret. */
function verifyCheckoutSignature({ orderId, paymentId, signature }) {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret) {
    throw configurationError('RAZORPAY_KEY_SECRET is not set; cannot verify a payment signature');
  }
  if (!orderId || !paymentId || !signature) return false;
  return safeEqualHex(hmacHex(`${orderId}|${paymentId}`, secret), signature);
}

/**
 * Webhook signature: HMAC-SHA256 over the exact request body bytes. The caller
 * must hand over the raw Buffer — re-serialised JSON differs from the original
 * bytes in key order and whitespace, which invalidates every signature.
 */
function verifyWebhookSignature(rawBody, signature) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    throw configurationError('RAZORPAY_WEBHOOK_SECRET is not set; cannot verify webhook signatures');
  }
  if (!Buffer.isBuffer(rawBody)) {
    // Report this separately from a mismatch: a parsed body can never match the
    // signature, and logging it as one would send us hunting an attack that
    // happened to be our own body parser.
    const error = new Error('Webhook body was not received as raw bytes');
    error.code = 'WEBHOOK_BODY_NOT_RAW';
    throw error;
  }
  if (!signature) return false;
  return safeEqualHex(hmacHex(rawBody.toString('utf8'), secret), signature);
}

module.exports = {
  createGatewayOrder,
  createRefund,
  fetchGatewayPayment,
  getCheckoutCurrency,
  getPublicKey,
  resolveCharge,
  verifyCheckoutSignature,
  verifyWebhookSignature,
};
