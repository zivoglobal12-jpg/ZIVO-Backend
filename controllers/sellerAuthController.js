const Seller = require('../models/Seller');
const { isValidAadhaar, normaliseAadhaar } = require('../utils/aadhaar');
const jwt = require('jsonwebtoken');
const cloudinary = require('cloudinary').v2;
const { normalizeIndianMobile, sendCode, checkCode, issuePhoneToken, readPhoneToken } = require('../utils/phoneOtp');

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});


// In-memory CAPTCHA store (captchaId -> { code, expiresAt })
const captchaStore = {};

const generateCaptchaCode = () => {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
};

// @desc    Generate Backend Security CAPTCHA
// @route   GET /api/seller-auth/captcha
// @access  Public
exports.getCaptcha = async (req, res) => {
  try {
    const captchaId = 'cap_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
    const code = generateCaptchaCode();
    captchaStore[captchaId] = { code, expiresAt: Date.now() + 10 * 60 * 1000 };

    res.json({ success: true, captchaId, code });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to generate CAPTCHA' });
  }
};

const validateCaptchaToken = (captchaId, captchaInput) => {
  if (!captchaId || !captchaInput) return true; // Optional soft fallback if not sent
  const record = captchaStore[captchaId];
  if (!record) return false;
  if (Date.now() > record.expiresAt) {
    delete captchaStore[captchaId];
    return false;
  }
  const isMatch = record.code.toUpperCase() === captchaInput.trim().toUpperCase();
  delete captchaStore[captchaId]; // Consume once
  return isMatch;
};

// Helper function to generate JWT
const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: '30d',
  });
};

function findByPhone(e164) {
  const last10 = e164.slice(-10);
  return Seller.findOne({ $or: [{ phone: e164 }, { phone: last10 }, { phone: new RegExp(last10 + '$') }] });
}

// @desc    Send a verification code by SMS to the seller's mobile number
// @route   POST /api/seller-auth/send-otp   { phone, channel?: 'sms' | 'voice', email?, captchaId?, captchaInput? }
// @access  Public
exports.sendOtp = async (req, res) => {
  try {
    const { email, phone, captchaId, captchaInput } = req.body;
    const channel = ['voice', 'both'].includes(req.body.channel) ? req.body.channel : 'sms';
    const mobile = normalizeIndianMobile(phone);
    if (!mobile) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Indian mobile number' });

    if (email) {
      const existingSellerEmail = await Seller.findOne({ email: String(email).trim().toLowerCase() });
      if (existingSellerEmail) {
        return res.status(400).json({ success: false, message: 'An account with this email address already exists. Please log in.' });
      }
    }
    if (await findByPhone(mobile)) {
      return res.status(400).json({ success: false, message: 'An account with this phone number already exists. Please log in.' });
    }

    if (captchaId && captchaInput) {
      const isValid = validateCaptchaToken(captchaId, captchaInput);
      if (!isValid) {
        return res.status(400).json({ success: false, message: 'Invalid or expired CAPTCHA code. Please try again.' });
      }
    }

    await sendCode(mobile, channel);
    const shown = mobile.replace(/^(\+91)(\d{5})(\d{5})$/, '$1 $2 $3');
    res.json({
      success: true,
      channel,
      phone: mobile,
      message: channel === 'voice' ? `You will get a call on ${shown} with your OTP` : channel === 'both' ? `OTP sent by SMS and a call to ${shown}` : `OTP sent by SMS to ${shown}`,
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('Error sending OTP:', error);
    res.status(status).json({ success: false, message: error.status ? error.message : 'Failed to send OTP. Please try again.' });
  }
};

// @desc    Check the SMS code; returns a short-lived token that registration requires
// @route   POST /api/seller-auth/verify-otp   { phone, otp }
// @access  Public
exports.verifyOtp = async (req, res) => {
  try {
    const mobile = normalizeIndianMobile(req.body.phone);
    if (!mobile || !req.body.otp) return res.status(400).json({ success: false, message: 'Mobile number and OTP are required' });

    const ok = await checkCode(mobile, String(req.body.otp).trim());
    if (!ok) return res.status(400).json({ success: false, message: 'Incorrect OTP. Please try again.' });

    res.json({ success: true, message: 'Mobile number verified.', phone: mobile, verificationToken: issuePhoneToken(mobile) });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('Error verifying OTP:', error);
    res.status(status).json({ success: false, message: error.status ? error.message : 'Server error during OTP verification.' });
  }
};

// @desc    Register a new seller
// @route   POST /api/seller-auth/register
// @access  Public
exports.registerSeller = async (req, res) => {
  try {
    const { name, email, password, phone: rawPhone, verificationToken, bankName, accountName, accountNo, ifscCode, aadhaarNumber, bio, city, state } = req.body;

    // Only require core fields — profile details are completed later
    if (!name || !password || !rawPhone) {
      return res.status(400).json({ success: false, message: 'Please provide name, mobile number and password.' });
    }
    // Email is optional since sign-up uses the verified mobile number.
    const cleanEmail = String(email || '').trim().toLowerCase() || undefined;
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address or leave it empty.' });
    }

    // The number must be the one verified by SMS a few minutes ago.
    const phone = normalizeIndianMobile(rawPhone);
    if (!phone) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Indian mobile number' });
    if (readPhoneToken(verificationToken) !== phone) {
      return res.status(400).json({ success: false, code: 'PHONE_NOT_VERIFIED', message: 'Please verify your mobile number with the OTP first.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
    }

    if (cleanEmail && (await Seller.findOne({ email: cleanEmail }))) {
      return res.status(400).json({ success: false, message: 'A seller with this email already exists' });
    }

    if (await findByPhone(phone)) {
      return res.status(400).json({ success: false, message: 'A seller with this phone number already exists' });
    }

    const sellerData = {
      name,
      ...(cleanEmail ? { email: cleanEmail } : {}),
      password,
      phone,
      bio: bio || '',
      city: city || '',
      state: state || '',
      location: city && state ? `${city}, ${state}` : '',
      status: 'active',
      kycStatus: 'pending',
    };

    if (bankName || accountName || accountNo || ifscCode) {
      sellerData.documents = {
        bankDetails: { bankName: bankName || '', accountName: accountName || '', accountNo: accountNo || '', ifsc: ifscCode || '', status: 'pending' },
        // Only a well-formed Aadhaar is kept, and it waits for review like any other.
        idProof: isValidAadhaar(aadhaarNumber)
          ? { aadhaarNumber: normaliseAadhaar(aadhaarNumber), status: 'pending' }
          : { status: 'pending' }
      };
    }

    const seller = new Seller(sellerData);
    await seller.save();

    res.status(201).json({
      success: true,
      message: 'Seller registered successfully',
      token: generateToken(seller._id),
      data: {
        id: seller._id,
        name: seller.name,
        email: seller.email || '',
        phone: seller.phone,
        status: seller.status
      }
    });
  } catch (error) {
    console.error('Error registering seller:', error);
    res.status(500).json({ success: false, message: 'Server error during registration' });
  }
};


// @desc    Login seller
// @route   POST /api/seller-auth/login
// @access  Public
exports.loginSeller = async (req, res) => {
  try {
    const { email, phone, password, captchaId, captchaInput } = req.body;
    const identifier = String(phone || email || '').trim();

    if (!identifier || !password) {
      return res.status(400).json({ success: false, message: 'Please provide your mobile number and password' });
    }

    if (captchaId && captchaInput) {
      const isValid = validateCaptchaToken(captchaId, captchaInput);
      if (!isValid) {
        return res.status(400).json({ success: false, message: 'Invalid or expired CAPTCHA code. Please try again.' });
      }
    }

    // Check for seller and explicitly select password field
    const mobile = normalizeIndianMobile(identifier);
    const seller = mobile
      ? await findByPhone(mobile).select('+password')
      : await Seller.findOne({ email: identifier }).select('+password');

    if (!seller) {
      return res.status(404).json({ success: false, message: 'Account not found. This mobile number is not registered.' });
    }

    if (!(await seller.matchPassword(password))) {
      return res.status(401).json({ success: false, message: 'Invalid password. Please check your password.' });
    }

    if (seller.status === 'suspended') {
      return res.status(403).json({ success: false, message: 'Your account has been banned by the administrator. Please contact support.' });
    }

    res.status(200).json({
      success: true,
      message: 'Logged in successfully',
      token: generateToken(seller._id),
      data: {
        id: seller._id,
        name: seller.name,
        email: seller.email || '',
        phone: seller.phone,
        status: seller.status,
        kycStatus: seller.kycStatus
      }
    });
  } catch (error) {
    console.error('Error logging in seller:', error);
    res.status(500).json({ success: false, message: 'Server error during login' });
  }
};

// @desc    Logout seller
// @route   POST /api/seller-auth/logout
// @access  Public
exports.logoutSeller = async (req, res) => {
  res.json({ success: true, message: 'Logged out successfully' });
};

// @desc    Update seller profile
// @route   PUT /api/seller-auth/profile
// @access  Private
exports.updateSellerProfile = async (req, res) => {
  try {
    const seller = await Seller.findById(req.seller._id);

    if (seller) {
      seller.name = req.body.name || seller.name;
      seller.phone = req.body.phone || seller.phone;
      seller.bio = req.body.bio !== undefined ? req.body.bio : seller.bio;
      seller.city = req.body.city || seller.city;
      seller.state = req.body.state || seller.state;
      
      if (req.body.avatarUrl && req.body.avatarUrl.startsWith('data:image')) {
        const uploadResponse = await cloudinary.uploader.upload(req.body.avatarUrl, {
          folder: 'kalivo/sellers',
        });
        seller.avatar = uploadResponse.secure_url;
      } else if (req.body.avatarUrl) {
        seller.avatar = req.body.avatarUrl;
      }
      
      // Compute location if city or state changed
      if (req.body.city || req.body.state) {
        seller.location = `${seller.city}, ${seller.state}`;
      }

      if (req.body.password) {
        seller.password = req.body.password;
      }

      // Update documents (bankDetails, idProof)
      if (req.body.bankName || req.body.accountName || req.body.accountNo || req.body.ifscCode || req.body.aadhaarNumber) {
        if (!seller.documents) seller.documents = {};
        
        if (req.body.bankName || req.body.accountName || req.body.accountNo || req.body.ifscCode) {
          seller.documents.bankDetails = {
            bankName: req.body.bankName || seller.documents?.bankDetails?.bankName || '',
            accountName: req.body.accountName || seller.documents?.bankDetails?.accountName || '',
            accountNo: req.body.accountNo || seller.documents?.bankDetails?.accountNo || '',
            ifsc: req.body.ifscCode || seller.documents?.bankDetails?.ifsc || '',
            status: seller.documents?.bankDetails?.status || 'pending',
          };
        }

        if (req.body.aadhaarNumber) {
          if (!isValidAadhaar(req.body.aadhaarNumber)) {
            return res.status(400).json({
              success: false,
              code: 'AADHAAR_INVALID',
              message: 'That Aadhaar number is not valid. Check all 12 digits and try again.',
            });
          }
          // A new Aadhaar can only be added through OTP verification (POST /kyc/aadhaar/send-otp).
          const digits = normaliseAadhaar(req.body.aadhaarNumber);
          const previous = seller.documents?.idProof || {};
          if (previous.aadhaarNumber !== digits) {
            return res.status(400).json({
              success: false,
              code: 'AADHAAR_OTP_REQUIRED',
              message: 'Please verify your Aadhaar with OTP from the KYC screen.',
            });
          }
        }
      }

      const updatedSeller = await seller.save({ runValidators: false }); // Disable full validation to allow partial updates of older records

      res.json({
        success: true,
        message: 'Profile updated successfully',
        data: {
          id: updatedSeller._id,
          name: updatedSeller.name,
          email: updatedSeller.email,
          phone: updatedSeller.phone,
          bio: updatedSeller.bio,
          city: updatedSeller.city,
          state: updatedSeller.state,
          location: updatedSeller.location,
          avatarUrl: updatedSeller.avatarUrl,
        }
      });
    } else {
      res.status(404).json({ success: false, message: 'Seller not found' });
    }
  } catch (error) {
    console.error('Error updating profile:', error);
    res.status(500).json({ success: false, message: 'Server error during profile update' });
  }
};

// @desc    Get seller profile
// @route   GET /api/seller-auth/profile
// @access  Private
exports.getSellerProfile = async (req, res) => {
  try {
    const seller = await Seller.findById(req.seller._id).select('-password');
    if (seller) {
      res.json({ success: true, data: seller });
    } else {
      res.status(404).json({ success: false, message: 'Seller not found' });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};


// ─── Forgot password by mobile OTP ────────────────────────────────────────────
const { createPasswordReset } = require('../utils/passwordReset');
const sellerReset = createPasswordReset({
  role: 'seller',
  findByMobile: findByPhone,
  preview: (account) => ({
    name: account.name,
    avatar: account.avatar || '',
    location: [account.city, account.state].filter(Boolean).join(', '),
    memberSince: account.createdAt,
    email: account.email ? account.email.replace(/^(.).*(@.*)$/, '$1•••$2') : '',
  }),
  blocked: (account) => (account.status === 'suspended' ? 'This account has been suspended. Please contact support.' : null),
});
// POST /api/seller-auth/forgot-password/send-otp   { phone, channel? }
exports.forgotPasswordSendOtp = sellerReset.sendOtp;
// POST /api/seller-auth/forgot-password/verify-otp { phone, otp } → { account, resetToken }
exports.forgotPasswordVerifyOtp = sellerReset.verifyOtp;
// POST /api/seller-auth/forgot-password/reset      { resetToken, password }
exports.forgotPasswordReset = sellerReset.reset(Seller);
