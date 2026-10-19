const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { normalizeIndianMobile, sendCode, checkCode } = require('./phoneOtp');

/**
 * "Forgot password" by mobile OTP, shared by sellers and reviewers:
 *
 *   1. send-otp   { phone, channel }  → code by SMS or call (only if an account has that number)
 *   2. verify-otp { phone, otp }      → the account it belongs to (name, photo, city) + a 15-minute reset token
 *   3. the app asks "Is this your account?"; on yes:
 *      reset      { resetToken, password } → new password saved
 *
 * The reset token carries a fingerprint of the current password hash, so it
 * stops working the moment the password changes: it can be used once.
 */

const TOKEN_TTL = '15m';

function fail(res, status, message, extra = {}) {
  return res.status(status).json({ success: false, message, ...extra });
}

function fingerprint(passwordHash) {
  return crypto.createHash('sha256').update(String(passwordHash || '')).digest('hex').slice(0, 16);
}

function handleError(res, error, label) {
  const status = error.status || 500;
  if (status >= 500) console.error(`[${label}]`, error);
  return fail(res, status, error.status ? error.message : 'Something went wrong. Please try again.');
}

/**
 * @param {object} opts
 * @param {string} opts.role           'seller' | 'reviewer' (kept in the token so one can't reset the other)
 * @param {Function} opts.findByMobile (e164) => Mongoose query for the account
 * @param {Function} opts.preview      (account) => what the app shows on "Is this your account?"
 * @param {Function} [opts.blocked]    (account) => message when the account may not reset, else null
 */
function createPasswordReset({ role, findByMobile, preview, blocked = () => null }) {
  const label = `${role}-password-reset`;

  const sendOtp = async (req, res) => {
    try {
      const mobile = normalizeIndianMobile(req.body.phone || req.body.mobileNumber);
      if (!mobile) return fail(res, 400, 'Enter a valid 10-digit Indian mobile number');
      const account = await findByMobile(mobile);
      if (!account) return fail(res, 404, 'No account is registered with this mobile number.');
      const reason = blocked(account);
      if (reason) return fail(res, 403, reason);

      const channel = ['voice', 'both'].includes(req.body.channel) ? req.body.channel : 'sms';
      await sendCode(mobile, channel);
      const shown = mobile.replace(/^(\+91)(\d{5})(\d{5})$/, '$1 $2 $3');
      res.json({
        success: true,
        channel,
        message: channel === 'voice' ? `You will get a call on ${shown} with your OTP` : channel === 'both' ? `OTP sent by SMS and a call to ${shown}` : `OTP sent by SMS to ${shown}`,
      });
    } catch (error) {
      handleError(res, error, label);
    }
  };

  const verifyOtp = async (req, res) => {
    try {
      const mobile = normalizeIndianMobile(req.body.phone || req.body.mobileNumber);
      if (!mobile || !req.body.otp) return fail(res, 400, 'Mobile number and OTP are required');
      const ok = await checkCode(mobile, String(req.body.otp).trim());
      if (!ok) return fail(res, 400, 'Incorrect OTP. Please try again.');

      const account = await findByMobile(mobile).select('+password');
      if (!account) return fail(res, 404, 'No account is registered with this mobile number.');

      const resetToken = jwt.sign(
        { kind: 'password_reset', role, id: String(account._id), fp: fingerprint(account.password) },
        process.env.JWT_SECRET,
        { expiresIn: TOKEN_TTL }
      );
      res.json({ success: true, message: 'Mobile number verified.', account: preview(account), resetToken });
    } catch (error) {
      handleError(res, error, label);
    }
  };

  const reset = (Model) => async (req, res) => {
    try {
      const { resetToken, password } = req.body;
      if (!password || String(password).length < 6) return fail(res, 400, 'Password must be at least 6 characters');

      let decoded;
      try {
        decoded = jwt.verify(String(resetToken || ''), process.env.JWT_SECRET);
      } catch {
        return fail(res, 400, 'This reset session has expired. Please verify your mobile number again.', { code: 'RESET_EXPIRED' });
      }
      if (decoded.kind !== 'password_reset' || decoded.role !== role) return fail(res, 400, 'Invalid reset session.');

      const account = await Model.findById(decoded.id).select('+password');
      if (!account || fingerprint(account.password) !== decoded.fp) {
        return fail(res, 400, 'This reset link was already used. Please start again.', { code: 'RESET_EXPIRED' });
      }
      const reason = blocked(account);
      if (reason) return fail(res, 403, reason);

      account.password = String(password); // hashed by the model's pre-save hook
      await account.save();
      res.json({ success: true, message: 'Your password has been changed. Please log in with the new password.' });
    } catch (error) {
      handleError(res, error, label);
    }
  };

  return { sendOtp, verifyOtp, reset };
}

module.exports = { createPasswordReset };
