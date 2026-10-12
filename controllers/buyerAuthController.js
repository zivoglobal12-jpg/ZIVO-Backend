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
