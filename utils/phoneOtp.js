const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const PhoneOtp = require('../models/PhoneOtp');

/**
 * Mobile number verification by SMS. We generate the 6-digit code, keep only
 * its HMAC in MongoDB (works on serverless, where memory is not shared), and
 * hand delivery to 2Factor.in (TWOFACTOR_API_KEY), an Indian OTP gateway.
 *
 * Two channels, the seller picks:
 *   sms    text message. Needs an approved OTP template on 2Factor for India's
 *          DLT rules; set its name in TWOFACTOR_SMS_TEMPLATE. Until one is
 *          approved, 2Factor may deliver the code as a call instead.
 *   voice  an automated call that reads the code out.
 *
 * For local development without a key, OTP_DEV_MODE=true prints the code to
 * the server console instead of sending it (never in production).
 */

const CODE_LENGTH = 6;
const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_ATTEMPTS = 5;
const TOKEN_TTL = '20m';

function otpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

/** Indian mobile numbers only: 10 digits starting 6–9, with or without +91 / 0. Returns +91XXXXXXXXXX. */
function normalizeIndianMobile(input) {
  let digits = String(input || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (!/^[6-9]\d{9}$/.test(digits)) return null;
  return `+91${digits}`;
}

function smsConfigured() {
  return Boolean(process.env.TWOFACTOR_API_KEY);
}

function devMode() {
  return process.env.OTP_DEV_MODE === 'true' && process.env.NODE_ENV !== 'production';
}

function hashCode(phone, code) {
  return crypto.createHmac('sha256', process.env.JWT_SECRET).update(`${phone}:${code}`).digest('hex');
}

const CHANNELS = ['sms', 'voice', 'both'];

function twoFactorUrl(phone, code, channel) {
  const key = encodeURIComponent(process.env.TWOFACTOR_API_KEY);
  const mobile = phone.slice(-10);
  if (channel === 'voice') return `https://2factor.in/API/V1/${key}/VOICE/${mobile}/${code}`;
  const template = process.env.TWOFACTOR_SMS_TEMPLATE;
  return `https://2factor.in/API/V1/${key}/SMS/${mobile}/${code}${template ? `/${encodeURIComponent(template)}` : ''}`;
}

async function sendViaTwoFactor(phone, code, channel) {
  let data = {};
  try {
    const res = await fetch(twoFactorUrl(phone, code, channel), { method: 'POST' });
    data = await res.json().catch(() => ({}));
    if (res.ok && data.Status === 'Success') return;
  } catch (error) {
    console.error('[2factor] request failed:', error.message);
    throw otpError('Could not send the verification SMS. Please try again.', 502);
  }
  // Never log the code; the gateway's own message is enough to diagnose.
  console.error(`[2factor] ${channel} send failed:`, data.Status, data.Details);
  if (/balance|credit/i.test(String(data.Details))) throw otpError('SMS service is temporarily unavailable. Please try again later.', 503);
  if (/invalid.*(phone|number)/i.test(String(data.Details))) throw otpError('This mobile number is not valid.');
  throw otpError('Could not send the verification SMS. Please try again.', 502);
}

/** Create a fresh code for `phone` (+91…) and send it by `channel`: 'sms', 'voice', or 'both' (same code, SMS + call). */
async function sendCode(phone, channel = 'sms') {
  if (!CHANNELS.includes(channel)) throw otpError('Choose SMS, a phone call, or both.');
  if (!smsConfigured() && !devMode()) throw otpError('SMS verification is not configured on the server yet.', 503);

  const existing = await PhoneOtp.findOne({ phone });
  if (existing && Date.now() - existing.lastSentAt.getTime() < RESEND_COOLDOWN_MS) {
    const wait = Math.ceil((RESEND_COOLDOWN_MS - (Date.now() - existing.lastSentAt.getTime())) / 1000);
    throw otpError(`Please wait ${wait}s before requesting another code.`, 429);
  }

  const code = String(crypto.randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0');
  const now = new Date();
  await PhoneOtp.findOneAndUpdate(
    { phone },
    { $set: { codeHash: hashCode(phone, code), attempts: 0, lastSentAt: now, expiresAt: new Date(now.getTime() + CODE_TTL_MS) } },
    { upsert: true }
  );

  if (smsConfigured()) {
    const routes = channel === 'both' ? ['sms', 'voice'] : [channel];
    const results = await Promise.allSettled(routes.map((route) => sendViaTwoFactor(phone, code, route)));
    if (results.every((r) => r.status === 'rejected')) {
      await PhoneOtp.deleteOne({ phone }); // nothing was sent, so allow an immediate retry
      throw results[0].reason;
    }
  } else {
    console.log(`[otp-dev] Verification code for ${phone} (${channel}): ${code}`);
  }
}

/** True when `code` is right for `phone`; the code is single-use. */
async function checkCode(phone, code) {
  if (!new RegExp(`^\\d{${CODE_LENGTH}}$`).test(String(code || ''))) throw otpError(`Enter the ${CODE_LENGTH}-digit code from the SMS.`);
  const record = await PhoneOtp.findOne({ phone });
  if (!record || record.expiresAt.getTime() < Date.now()) throw otpError('This code has expired. Please request a new one.');
  if (record.attempts >= MAX_ATTEMPTS) {
    await PhoneOtp.deleteOne({ _id: record._id });
    throw otpError('Too many wrong attempts. Please request a new code.', 429);
  }

  const expected = Buffer.from(record.codeHash, 'hex');
  const given = Buffer.from(hashCode(phone, String(code)), 'hex');
  if (!crypto.timingSafeEqual(expected, given)) {
    await PhoneOtp.updateOne({ _id: record._id }, { $inc: { attempts: 1 } });
    return false;
  }
  await PhoneOtp.deleteOne({ _id: record._id });
  return true;
}

/** Short-lived proof that `phone` was verified, required by registration. */
function issuePhoneToken(phone) {
  return jwt.sign({ kind: 'phone_verified', phone }, process.env.JWT_SECRET, { expiresIn: TOKEN_TTL });
}

/** The verified phone inside a token, or null. */
function readPhoneToken(token) {
  try {
    const decoded = jwt.verify(String(token || ''), process.env.JWT_SECRET);
    return decoded.kind === 'phone_verified' ? decoded.phone : null;
  } catch {
    return null;
  }
}

module.exports = { CODE_LENGTH, normalizeIndianMobile, smsConfigured, sendCode, checkCode, issuePhoneToken, readPhoneToken };
