const Buyer = require('../models/Buyer');
const jwt = require('jsonwebtoken');

// Generate JWT
const generateToken = (id) => {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is not configured; cannot issue buyer sessions');
  }
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: '30d',
  });
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function buyerIdentity(buyer) {
  return {
    _id: buyer._id,
    name: buyer.name,
    email: buyer.email,
    phone: buyer.phone || '',
    role: buyer.role,
    token: generateToken(buyer._id),
  };
}

// @desc    Register a new buyer
// @route   POST /api/buyer-auth/register
exports.registerBuyer = async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const phone = String(req.body.phone || '').trim();

    if (name.length < 2) {
      return res.status(400).json({ success: false, message: 'Please enter your full name' });
    }
    if (!EMAIL_PATTERN.test(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address' });
    }
    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
    }
    if (phone && !/^[0-9+\-\s()]{6,20}$/.test(phone)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid phone number' });
    }

    const existing = await Buyer.findOne({ email });
    if (existing) {
      if (existing.isBlocked) {
        return res.status(403).json({ success: false, message: 'This account is not permitted to register' });
      }
      return res.status(400).json({ success: false, message: 'An account with this email already exists' });
    }

    const buyer = await Buyer.create({ name, email, password, phone });

    res.status(201).json({ success: true, data: buyerIdentity(buyer) });
  } catch (error) {
    console.error('Error registering buyer:', error);
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: 'An account with this email already exists' });
    }
    res.status(500).json({ success: false, message: 'Registration failed' });
  }
};

// @desc    Auth buyer & get token
// @route   POST /api/buyer-auth/login
exports.loginBuyer = async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email and password are required' });
    }

    const buyer = await Buyer.findOne({ email }).select('+password');

    // One message for both cases: distinguishing "no such account" from "wrong
    // password" turns the login form into an account enumerator.
    if (!buyer || !(await buyer.matchPassword(password))) {
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }
    if (buyer.isBlocked) {
      return res.status(403).json({ success: false, message: 'This account has been suspended' });
    }

    res.json({ success: true, data: buyerIdentity(buyer) });
  } catch (error) {
    console.error('Error logging buyer in:', error);
    res.status(500).json({ success: false, message: 'Login failed' });
  }
};

// @desc    Get buyer profile
// @route   GET /api/buyer-auth/profile
exports.getBuyerProfile = async (req, res) => {
  try {
    const buyer = await Buyer.findById(req.buyer._id).select('-password');
    if (!buyer) {
      return res.status(404).json({ success: false, message: 'Buyer not found' });
    }
    res.json({ success: true, data: buyer });
  } catch (error) {
    console.error('Error loading buyer profile:', error);
    res.status(500).json({ success: false, message: 'Failed to load profile' });
  }
};

/* ───────────────────────── Forgot password (email code) ───────────────────────── */

const { sendEmailCode, verifyEmailCode } = require('../utils/emailOtp');

const RESET_PURPOSE = 'buyer_password_reset';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// @desc    Email a 6-digit code to reset the password
// @route   POST /api/buyer-auth/forgot-password  { email }
// The reply is the same whether or not an account exists, so the form cannot
// be used to find out who has an account.
exports.forgotPassword = async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return res.status(400).json({ success: false, message: 'Enter a valid email address' });

    const buyer = await Buyer.findOne({ email }).select('name isBlocked');
    if (buyer && !buyer.isBlocked) {
      await sendEmailCode(email, RESET_PURPOSE, {
        subject: 'Your Kalivo password reset code',
        heading: 'Reset your password',
        line: `Hi ${buyer.name || 'there'}, use this code to choose a new password for your Kalivo account. If you did not ask for it, you can ignore this email.`,
      });
    }
    res.json({ success: true, message: 'If an account exists for this email, a 6-digit code is on its way. It is valid for 10 minutes.' });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('Error sending buyer reset code:', error);
    res.status(500).json({ success: false, message: 'Could not send the code. Please try again.' });
  }
};

// @desc    Check the code and set a new password
// @route   POST /api/buyer-auth/reset-password  { email, code, password }
exports.resetPassword = async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const code = String(req.body.code || '').trim();
    const password = String(req.body.password || '');
    if (!EMAIL_RE.test(email)) return res.status(400).json({ success: false, message: 'Enter a valid email address' });
    if (password.length < 6) return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });

    await verifyEmailCode(email, RESET_PURPOSE, code); // single use; throws on a wrong or expired code
    const buyer = await Buyer.findOne({ email }).select('+password');
    if (!buyer || buyer.isBlocked) return res.status(400).json({ success: false, message: 'This code is not valid. Please request a new one.' });

    buyer.password = password;
    await buyer.save();
    res.json({ success: true, message: 'Your password has been changed. You can sign in now.' });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('Error resetting buyer password:', error);
    res.status(500).json({ success: false, message: 'Could not reset the password. Please try again.' });
  }
};
