const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const mongoose = require('mongoose');

/**
 * Email verification by a 6-digit code, used when the main admin creates an
 * employee: the code goes to the employee's inbox and the admin enters it.
 * Codes live in MongoDB (works on serverless), hashed, for 10 minutes.
 *
 * Sends through SMTP_HOST / SMTP_PORT / SMTP_SECURE / SMTP_USER / SMTP_PASS /
 * SMTP_FROM. Locally, OTP_DEV_MODE=true without SMTP prints the code instead.
 */

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_ATTEMPTS = 5;

const EmailOtp =
  mongoose.models.EmailOtp ||
  mongoose.model(
    'EmailOtp',
    new mongoose.Schema({
      email: { type: String, required: true, unique: true },
      purpose: { type: String, required: true },
      codeHash: { type: String, required: true },
      attempts: { type: Number, default: 0 },
      lastSentAt: { type: Date, required: true },
      expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
    })
  );

function otpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function smtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function devMode() {
  return process.env.OTP_DEV_MODE === 'true' && process.env.NODE_ENV !== 'production';
}

function hashCode(email, purpose, code) {
  return crypto.createHmac('sha256', process.env.JWT_SECRET).update(`${purpose}:${email}:${code}`).digest('hex');
}

let transporter;
function mailer() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT, 10) || 587,
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transporter;
}

/** Send a fresh code to `email` for `purpose` (e.g. 'employee'). */
async function sendEmailCode(email, purpose, { subject, heading, line }) {
  if (!smtpConfigured() && !devMode()) throw otpError('Email sending is not configured on the server (SMTP).', 503);

  const existing = await EmailOtp.findOne({ email });
  if (existing && Date.now() - existing.lastSentAt.getTime() < RESEND_COOLDOWN_MS) {
    const wait = Math.ceil((RESEND_COOLDOWN_MS - (Date.now() - existing.lastSentAt.getTime())) / 1000);
    throw otpError(`Please wait ${wait}s before sending another code.`, 429);
  }

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const now = new Date();
  await EmailOtp.findOneAndUpdate(
    { email },
    { $set: { purpose, codeHash: hashCode(email, purpose, code), attempts: 0, lastSentAt: now, expiresAt: new Date(now.getTime() + CODE_TTL_MS) } },
    { upsert: true }
  );

  if (!smtpConfigured()) {
    console.log(`[email-otp-dev] Code for ${email} (${purpose}): ${code}`);
    return;
  }
  try {
    await mailer().sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: email,
      subject,
      text: `${heading}\n\n${line}\n\nYour code: ${code}\n\nIt expires in 10 minutes. If you did not expect this, ignore this email.`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: auto; padding: 32px; background: #f9f9f9; border-radius: 12px;">
          <h2 style="color: #1A1A2E; margin: 0 0 8px;">${heading}</h2>
          <p style="color: #555; margin: 0 0 24px;">${line} It expires in 10 minutes.</p>
          <div style="font-size: 40px; font-weight: 800; letter-spacing: 12px; color: #C5A059; text-align: center; padding: 20px; background: #fff; border-radius: 8px; border: 2px dashed #C5A059;">${code}</div>
          <p style="color: #888; font-size: 12px; margin-top: 24px; text-align: center;">If you did not expect this, you can ignore this email.</p>
        </div>`,
    });
  } catch (error) {
    await EmailOtp.deleteOne({ email });
    console.error('[email-otp] send failed:', error.message);
    throw otpError('Could not send the email. Check the address and try again.', 502);
  }
}

/** Check the code; on success returns a 20-minute token proving `email` was verified. */
async function verifyEmailCode(email, purpose, code) {
  if (!/^\d{6}$/.test(String(code || ''))) throw otpError('Enter the 6-digit code from the email.');
  const record = await EmailOtp.findOne({ email, purpose });
  if (!record || record.expiresAt.getTime() < Date.now()) throw otpError('This code has expired. Please send a new one.');
  if (record.attempts >= MAX_ATTEMPTS) {
    await EmailOtp.deleteOne({ _id: record._id });
    throw otpError('Too many wrong attempts. Please send a new code.', 429);
  }
  const ok = crypto.timingSafeEqual(Buffer.from(record.codeHash, 'hex'), Buffer.from(hashCode(email, purpose, String(code)), 'hex'));
  if (!ok) {
    await EmailOtp.updateOne({ _id: record._id }, { $inc: { attempts: 1 } });
    throw otpError('Incorrect code. Please try again.');
  }
  await EmailOtp.deleteOne({ _id: record._id });
  return jwt.sign({ kind: 'email_verified', purpose, email }, process.env.JWT_SECRET, { expiresIn: '20m' });
}

/** The verified email inside a token from verifyEmailCode, or null. */
function readEmailToken(token, purpose) {
  try {
    const decoded = jwt.verify(String(token || ''), process.env.JWT_SECRET);
    return decoded.kind === 'email_verified' && decoded.purpose === purpose ? decoded.email : null;
  } catch {
    return null;
  }
}

module.exports = { sendEmailCode, verifyEmailCode, readEmailToken };
