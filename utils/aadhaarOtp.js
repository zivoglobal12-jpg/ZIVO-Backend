const crypto = require('crypto');

/**
 * Aadhaar verification by OTP.
 *
 * Two modes:
 *
 *   test       AADHAAR_OTP_TEST_MODE=true. No provider and no SMS: we generate
 *              the OTP and print it to the server log; the API also returns it
 *              so the seller app can print it to its console. Anyone can
 *              "verify" any valid-looking Aadhaar this way, so it is for
 *              building and demos only. Sellers verified like this are marked
 *              verifiedInTestMode and should re-verify once real mode is on.
 *              (Locally, OTP_DEV_MODE=true outside production does the same.)
 *
 *   cashfree   CASHFREE_VRS_CLIENT_ID / CASHFREE_VRS_CLIENT_SECRET set.
 *              UIDAI sends the OTP to the mobile linked with the Aadhaar.
 *              CASHFREE_VRS_ENV=sandbox|production (default sandbox).
 */

const BASE = {
  sandbox: 'https://sandbox.cashfree.com/verification',
  production: 'https://api.cashfree.com/verification',
};

function aadhaarError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function mode() {
  if (process.env.AADHAAR_OTP_TEST_MODE === 'true') return 'test';
  if (process.env.CASHFREE_VRS_CLIENT_ID && process.env.CASHFREE_VRS_CLIENT_SECRET) return 'cashfree';
  if (process.env.OTP_DEV_MODE === 'true' && process.env.NODE_ENV !== 'production') return 'test';
  return null;
}

function hashCode(refId, code) {
  return crypto.createHmac('sha256', process.env.JWT_SECRET).update(`${refId}:${code}`).digest('hex');
}

async function cashfree(path, body) {
  const base = BASE[process.env.CASHFREE_VRS_ENV === 'production' ? 'production' : 'sandbox'];
  let res;
  try {
    res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-client-id': process.env.CASHFREE_VRS_CLIENT_ID,
        'x-client-secret': process.env.CASHFREE_VRS_CLIENT_SECRET,
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    console.error('[aadhaar-otp] request failed:', error.message);
    throw aadhaarError('Aadhaar verification is temporarily unavailable. Please try again.', 502);
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;

  // Never log the Aadhaar number or OTP; the provider's code is enough.
  console.error('[aadhaar-otp]', path, res.status, data.code, data.message);
  const msg = String(data.message || '').toLowerCase();
  if (res.status === 409) throw aadhaarError('An OTP was just sent for this Aadhaar. Please wait 30 seconds and try again.', 429);
  if (res.status === 429) throw aadhaarError('Too many attempts. Please wait a few minutes and try again.', 429);
  if (res.status === 401 || res.status === 403 || res.status === 422 || data.code === 'x-client-secret_value_invalid') {
    throw aadhaarError('Aadhaar verification is temporarily unavailable. Please try again later.', 503);
  }
  if (res.status === 400) {
    if (msg.includes('expired') || msg.includes('session')) throw aadhaarError('The OTP has expired. Please request a new one.');
    if (msg.includes('not linked') || msg.includes('mobile')) throw aadhaarError('This Aadhaar is not linked to a mobile number, so OTP verification is not possible.');
    if (msg.includes('invalid aadhaar') || data.code === 'aadhaar_invalid') throw aadhaarError('This Aadhaar number is not valid.');
    if (msg.includes('otp') || data.code === 'otp_invalid') throw aadhaarError('Incorrect OTP. Please check and try again.');
    throw aadhaarError(data.message || 'Aadhaar verification failed.');
  }
  throw aadhaarError('Aadhaar verification is temporarily unavailable. Please try again.', 502);
}

/**
 * Start a verification. Returns { refId, message, codeHash, testOtp }:
 * codeHash and testOtp are set in test mode only.
 */
async function requestOtp(aadhaarNumber) {
  const current = mode();
  if (current === 'test') {
    const refId = `test-${crypto.randomBytes(6).toString('hex')}`;
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    console.log(`[aadhaar-otp TEST MODE] OTP for Aadhaar XXXX XXXX ${aadhaarNumber.slice(-4)}: ${code}`);
    return {
      refId,
      codeHash: hashCode(refId, code),
      testOtp: code,
      message: 'TEST MODE: no SMS is sent. The OTP is printed in the app console and the server log.',
    };
  }
  if (current === 'cashfree') {
    const data = await cashfree('/offline-aadhaar/otp', { aadhaar_number: aadhaarNumber });
    if (data.status !== 'SUCCESS' || !data.ref_id || /not linked/i.test(String(data.message))) {
      if (/not linked/i.test(String(data.message))) {
        throw aadhaarError('This Aadhaar is not linked to a mobile number, so OTP verification is not possible.');
      }
      throw aadhaarError(data.message || 'Could not send the Aadhaar OTP.');
    }
    return { refId: String(data.ref_id), codeHash: '', testOtp: '', message: 'OTP sent to the mobile number linked with your Aadhaar.' };
  }
  throw aadhaarError('Aadhaar OTP verification is not configured on the server yet.', 503);
}

/**
 * Check the OTP against the stored session. Returns the minimum we keep:
 * { name, testMode }.
 */
async function verifyOtp(session, otp, { fallbackName = '' } = {}) {
  if (!/^\d{6}$/.test(String(otp || ''))) throw aadhaarError('Enter the 6-digit OTP.');

  if (session.codeHash) {
    const expected = Buffer.from(session.codeHash, 'hex');
    const given = Buffer.from(hashCode(session.refId, String(otp)), 'hex');
    if (!crypto.timingSafeEqual(expected, given)) throw aadhaarError('Incorrect OTP. Please check and try again.');
    return { name: fallbackName, testMode: true };
  }

  if (mode() !== 'cashfree') throw aadhaarError('Aadhaar OTP verification is not configured on the server yet.', 503);
  const data = await cashfree('/offline-aadhaar/verify', { ref_id: String(session.refId), otp: String(otp) });
  if (data.status !== 'VALID') throw aadhaarError(data.message || 'Aadhaar verification failed.');
  return { name: data.name || '', testMode: false };
}

module.exports = { mode, requestOtp, verifyOtp };
