const Seller = require('../models/Seller');
const AadhaarOtpSession = require('../models/AadhaarOtpSession');
const { isValidAadhaar, normaliseAadhaar, maskAadhaar, kycSummary } = require('../utils/aadhaar');
const aadhaarOtp = require('../utils/aadhaarOtp');

/**
 * The seller verifies their own Aadhaar by OTP from the KYC screen.
 * Mounted under /api/seller-auth behind protectSeller.
 *
 *   POST kyc/aadhaar/send-otp   { aadhaarNumber, consent: true }
 *   POST kyc/aadhaar/verify-otp { otp }
 *
 * A verified Aadhaar is approved immediately; no admin review is needed.
 */

const SESSION_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function sendError(res, error, label) {
  const status = error.status || 500;
  if (status >= 500) console.error(`[${label}]`, error.message);
  res.status(status).json({ success: false, message: error.status ? error.message : 'Something went wrong. Please try again.' });
}

exports.sendAadhaarOtp = async (req, res) => {
  try {
    if (req.body.consent !== true) {
      return res.status(400).json({ success: false, message: 'Please give your consent to verify your Aadhaar.' });
    }
    const digits = normaliseAadhaar(req.body.aadhaarNumber);
    if (!isValidAadhaar(digits)) {
      return res.status(400).json({ success: false, message: 'That Aadhaar number is not valid. Check all 12 digits and try again.' });
    }

    const current = req.seller.documents?.idProof || {};
    if (current.verifiedVia === 'aadhaar_otp' && current.aadhaarNumber === digits) {
      return res.status(409).json({ success: false, message: 'This Aadhaar is already verified on your account.' });
    }
    // One Aadhaar, one seller account.
    const other = await Seller.findOne({
      _id: { $ne: req.seller._id },
      'documents.idProof.aadhaarNumber': digits,
      'documents.idProof.verifiedVia': 'aadhaar_otp',
    }).select('_id').lean();
    if (other) {
      return res.status(409).json({ success: false, message: 'This Aadhaar is already verified on another Kalivo account.' });
    }

    const { refId, codeHash, testOtp, message } = await aadhaarOtp.requestOtp(digits);
    await AadhaarOtpSession.findOneAndUpdate(
      { sellerId: req.seller._id },
      { $set: { aadhaarNumber: digits, refId, codeHash, attempts: 0, expiresAt: new Date(Date.now() + SESSION_MS) } },
      { upsert: true }
    );
    res.json({
      success: true,
      message,
      aadhaarMasked: maskAadhaar(digits),
      // Test mode only, so the app can print it to its console.
      ...(testOtp ? { testMode: true, testOtp } : {}),
    });
  } catch (error) {
    sendError(res, error, 'aadhaar-send-otp');
  }
};

exports.verifyAadhaarOtp = async (req, res) => {
  try {
    const session = await AadhaarOtpSession.findOne({ sellerId: req.seller._id });
    if (!session || session.expiresAt.getTime() < Date.now()) {
      return res.status(400).json({ success: false, message: 'The OTP has expired. Please request a new one.' });
    }
    if (session.attempts >= MAX_ATTEMPTS) {
      await session.deleteOne();
      return res.status(429).json({ success: false, message: 'Too many wrong attempts. Please request a new OTP.' });
    }

    let details;
    try {
      details = await aadhaarOtp.verifyOtp(session, String(req.body.otp || '').trim(), { fallbackName: req.seller.name });
    } catch (error) {
      if (error.status === 400) await AadhaarOtpSession.updateOne({ _id: session._id }, { $inc: { attempts: 1 } });
      throw error;
    }

    const seller = await Seller.findById(req.seller._id);
    if (!seller.documents) seller.documents = {};
    const previous = seller.documents.idProof?.toObject?.() || seller.documents.idProof || {};
    seller.documents.idProof = {
      ...previous,
      aadhaarNumber: session.aadhaarNumber,
      status: 'approved',
      verifiedVia: 'aadhaar_otp',
      verifiedAt: new Date(),
      nameOnRecord: details.name,
      verifiedInTestMode: details.testMode,
    };
    await seller.save({ validateBeforeSave: false });
    await session.deleteOne();

    res.json({
      success: true,
      message: 'Your Aadhaar is verified.',
      data: { ...kycSummary(seller), nameOnAadhaar: details.name },
    });
  } catch (error) {
    sendError(res, error, 'aadhaar-verify-otp');
  }
};
