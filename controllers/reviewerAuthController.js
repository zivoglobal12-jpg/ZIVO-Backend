const jwt = require('jsonwebtoken');
const Reviewer = require('../models/Reviewer');
const Artwork = require('../models/Artwork');
const cloudinary = require('cloudinary').v2;
const { normalizeIndianMobile, sendCode, checkCode, issuePhoneToken, readPhoneToken } = require('../utils/phoneOtp');

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

/** Reviewers may have a mobile stored as +91…, 91… or 10 digits: match on the last 10. */
function mobileQuery(e164) {
  const last10 = e164.slice(-10);
  return { $or: [{ mobileNumber: e164 }, { mobileNumber: last10 }, { mobileNumber: new RegExp(last10 + '$') }] };
}

// @desc    Send a verification code to the reviewer's mobile by SMS or call
// @route   POST /api/reviewer-auth/register-send-otp   { mobileNumber, channel?: 'sms' | 'voice' }
// @access  Public
const sendOtp = async (req, res) => {
  try {
    const mobile = normalizeIndianMobile(req.body.mobileNumber || req.body.phone);
    if (!mobile) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Indian mobile number' });
    const channel = ['voice', 'both'].includes(req.body.channel) ? req.body.channel : 'sms';
    const taken = await Reviewer.findOne(mobileQuery(mobile)).select('status').lean();
    // A rejected reviewer may appeal by registering again with their own number.
    if (taken && taken.status !== 'rejected') {
      return res.status(400).json({ success: false, message: 'An account with this mobile number already exists. Please log in.' });
    }

    await sendCode(mobile, channel);
    const shown = mobile.replace(/^(\+91)(\d{5})(\d{5})$/, '$1 $2 $3');
    res.json({
      success: true,
      channel,
      mobileNumber: mobile,
      message: channel === 'voice' ? `You will get a call on ${shown} with your OTP` : channel === 'both' ? `OTP sent by SMS and a call to ${shown}` : `OTP sent by SMS to ${shown}`,
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('Error sending reviewer OTP:', error);
    res.status(status).json({ success: false, message: error.status ? error.message : 'Failed to send OTP. Please try again.' });
  }
};

// @desc    Check the code; returns a short-lived token that registration requires
// @route   POST /api/reviewer-auth/register-verify-otp   { mobileNumber, otp }
// @access  Public
const verifyOtp = async (req, res) => {
  try {
    const mobile = normalizeIndianMobile(req.body.mobileNumber || req.body.phone);
    if (!mobile || !req.body.otp) return res.status(400).json({ success: false, message: 'Mobile number and OTP are required' });

    const ok = await checkCode(mobile, String(req.body.otp).trim());
    if (!ok) return res.status(400).json({ success: false, message: 'Incorrect OTP. Please try again.' });

    res.json({ success: true, message: 'Mobile number verified.', mobileNumber: mobile, verificationToken: issuePhoneToken(mobile) });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('Error verifying reviewer OTP:', error);
    res.status(status).json({ success: false, message: error.status ? error.message : 'Server error during OTP verification.' });
  }
};

const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: '30d',
  });
};

// @desc    Auth reviewer & get token
// @route   POST /api/reviewer-auth/login
// @access  Public
const authReviewer = async (req, res) => {
  const { email, mobileNumber, password } = req.body;

  try {
    const identifier = email || mobileNumber;
    const asMobile = normalizeIndianMobile(identifier);
    const reviewer = await Reviewer.findOne({
      $or: [{ email: identifier }, { mobileNumber: identifier }, ...(asMobile ? mobileQuery(asMobile).$or : [])]
    });

    if (!reviewer) {
      return res.status(404).json({ success: false, message: 'Account not found. This mobile number is not registered.' });
    }

    if (!(await reviewer.matchPassword(password))) {
      return res.status(401).json({ success: false, message: 'Invalid password. Please check your password.' });
    }

    if (reviewer.status === 'suspended') {
      return res.status(403).json({ success: false, message: 'Your account is banned. Contact admin.' });
    }
    if (reviewer.status === 'pending') {
      return res.status(403).json({ success: false, message: 'Your account is pending admin approval.' });
    }
    if (reviewer.status === 'rejected') {
      return res.status(403).json({ success: false, message: 'Admin has rejected your account, please try again.' });
    }
    
    res.json({
      success: true,
      token: generateToken(reviewer._id),
      user: {
        id: reviewer._id,
        name: reviewer.name,
        email: reviewer.email,
        mobileNumber: reviewer.mobileNumber,
        role: reviewer.role,
        department: reviewer.department,
        location: reviewer.location,
        city: reviewer.city,
        state: reviewer.state,
        address: reviewer.address,
        avatarUrl: reviewer.avatarUrl,
      }
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Register a new reviewer
// @route   POST /api/reviewer-auth/register
// @access  Public (Should be private in production)
const registerReviewer = async (req, res) => {
  const { name, email, password, verificationToken } = req.body;
  const city = String(req.body.city || '').trim().slice(0, 80);
  const state = String(req.body.state || '').trim().slice(0, 80);
  const location = [city, state].filter(Boolean).join(', ');

  try {
    if (!name || !password) {
      return res.status(400).json({ success: false, message: 'Please provide name, mobile number and password.' });
    }
    // Email is optional since sign-up uses the verified mobile number.
    const cleanEmail = String(email || '').trim().toLowerCase() || undefined;
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address or leave it empty.' });
    }
    const mobileNumber = normalizeIndianMobile(req.body.mobileNumber);
    if (!mobileNumber) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Indian mobile number' });
    if (readPhoneToken(verificationToken) !== mobileNumber) {
      return res.status(400).json({ success: false, code: 'PHONE_NOT_VERIFIED', message: 'Please verify your mobile number with the OTP first.' });
    }

    // The verified mobile number identifies the reviewer (an appeal finds their old account).
    const reviewerExists = await Reviewer.findOne(mobileQuery(mobileNumber));
    if (cleanEmail) {
      const emailOwner = await Reviewer.findOne({ email: cleanEmail }).select('_id').lean();
      if (emailOwner && String(emailOwner._id) !== String(reviewerExists?._id)) {
        return res.status(400).json({ success: false, message: 'An account with this email already exists.' });
      }
    }

    if (reviewerExists) {
      if (reviewerExists.status === 'rejected') {
        reviewerExists.name = name;
        if (cleanEmail) reviewerExists.email = cleanEmail;
        reviewerExists.mobileNumber = mobileNumber;
        if (city) reviewerExists.city = city;
        if (state) reviewerExists.state = state;
        if (location) reviewerExists.location = location;
        reviewerExists.password = password;
        reviewerExists.status = 'pending';
        
        await reviewerExists.save();
        
        return res.status(201).json({
          success: true,
          message: 'Appeal submitted successfully. Please wait for admin approval.',
          user: {
            id: reviewerExists._id,
            name: reviewerExists.name,
            email: reviewerExists.email,
            mobileNumber: reviewerExists.mobileNumber,
            role: reviewerExists.role,
            department: reviewerExists.department,
            location: reviewerExists.location,
            avatarUrl: reviewerExists.avatarUrl,
            status: reviewerExists.status,
          }
        });
      }

      return res.status(400).json({ success: false, message: 'An account with this mobile number already exists. Please log in.' });
    }

    const reviewerData = { name, password, mobileNumber, city, state, location, ...(cleanEmail ? { email: cleanEmail } : {}) };

    const reviewer = await Reviewer.create(reviewerData);

    if (reviewer) {
      res.status(201).json({
        success: true,
        message: 'Appeal submitted successfully. Please wait for admin approval.',
        user: {
          id: reviewer._id,
          name: reviewer.name,
          email: reviewer.email,
          mobileNumber: reviewer.mobileNumber,
          role: reviewer.role,
          department: reviewer.department,
          location: reviewer.location,
          avatarUrl: reviewer.avatarUrl,
          status: reviewer.status,
        }
      });
    } else {
      res.status(400).json({ success: false, message: 'Invalid reviewer data' });
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Get reviewer profile
// @route   GET /api/reviewer-auth/profile
// @access  Private
const getReviewerProfile = async (req, res) => {
  try {
    const reviewer = await Reviewer.findById(req.reviewer._id);

    if (reviewer) {
      res.json({
        success: true,
        user: {
          id: reviewer._id,
          employeeId: reviewer.employeeId,
          name: reviewer.name,
          email: reviewer.email,
          role: reviewer.role,
          department: reviewer.department,
          location: reviewer.location,
          city: reviewer.city,
          state: reviewer.state,
          address: reviewer.address,
          avatarUrl: reviewer.avatarUrl,
        }
      });
    } else {
      res.status(404).json({ success: false, message: 'Reviewer not found' });
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Get all reviewers
// @route   GET /api/reviewer-auth/all
// @access  Private/Admin
const getAllReviewers = async (req, res) => {
  try {
    const reviewers = await Reviewer.find({}).select('-password');
    res.json({ success: true, count: reviewers.length, data: reviewers });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Update reviewer profile
// @route   PUT /api/reviewer-auth/profile
// @access  Private
const updateReviewerProfile = async (req, res) => {
  try {
    const reviewer = await Reviewer.findById(req.reviewer._id);

    if (reviewer) {
      reviewer.name = req.body.name || reviewer.name;
      reviewer.city = req.body.city || reviewer.city;
      reviewer.state = req.body.state || reviewer.state;
      if (req.body.address !== undefined) {
        reviewer.address = req.body.address;
      }
      
      if (req.body.avatarUrl) {
        if (req.body.avatarUrl.startsWith('data:image')) {
          const uploadResponse = await cloudinary.uploader.upload(req.body.avatarUrl, {
            folder: 'kalivo_reviewers',
          });
          reviewer.avatarUrl = uploadResponse.secure_url;
        } else {
          reviewer.avatarUrl = req.body.avatarUrl;
        }
      }

      const updatedReviewer = await reviewer.save();

      res.json({
        success: true,
        user: {
          id: updatedReviewer._id,
          employeeId: updatedReviewer.employeeId,
          name: updatedReviewer.name,
          email: updatedReviewer.email,
          role: updatedReviewer.role,
          department: updatedReviewer.department,
          location: updatedReviewer.location,
          city: updatedReviewer.city,
          state: updatedReviewer.state,
          address: updatedReviewer.address,
          avatarUrl: updatedReviewer.avatarUrl,
        }
      });
    } else {
      res.status(404).json({ success: false, message: 'Reviewer not found' });
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Get artworks assigned to logged in reviewer
// @route   GET /api/reviewer-auth/artworks
// @access  Private
const getAssignedArtworks = async (req, res) => {
  try {
    const { search, status } = req.query;

    if (!req.reviewer || !req.reviewer._id) {
      return res.status(401).json({ success: false, message: 'Reviewer authentication required.' });
    }
    
    // Base filter: artworks assigned to this reviewer
    let filter = { reviewerId: req.reviewer._id };

    if (status && status !== 'ALL') {
      // Map 'URGENT' etc. from frontend if needed, but the backend stores 'under_review', 'pending_review'
      // Assuming frontend passes valid backend status or we map them. 
      // For now, let's just pass the exact status if provided.
      filter.status = status;
    }

    if (search) {
      filter.$or = [
        { title: { $regex: search, $options: 'i' } },
        { artistName: { $regex: search, $options: 'i' } }
      ];
    }

    const artworks = await Artwork.find(filter)
      .populate('sellerId', 'name email')
      .sort({ createdAt: -1 });

    res.json({ success: true, count: artworks.length, data: artworks });
  } catch (error) {
    console.error('Error fetching assigned artworks:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Change reviewer password
// @route   POST /api/reviewer-auth/change-password
// @access  Private
const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ success: false, message: 'Please provide both current and new passwords.' });
    }

    const reviewer = await Reviewer.findById(req.reviewer._id);
    if (!reviewer) {
      return res.status(404).json({ success: false, message: 'Reviewer not found.' });
    }

    const isMatch = await reviewer.matchPassword(currentPassword);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: 'Incorrect current password.' });
    }

    reviewer.password = newPassword;
    await reviewer.save();

    res.json({
      success: true,
      message: 'Password changed successfully.',
    });
  } catch (error) {
    console.error('Error changing password:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

const logoutReviewer = async (req, res) => {
  res.json({ success: true, message: 'Successfully logged out of reviewer portal.' });
};

// ─── Forgot password by mobile OTP ────────────────────────────────────────────
const { createPasswordReset } = require('../utils/passwordReset');
const reviewerReset = createPasswordReset({
  role: 'reviewer',
  findByMobile: (mobile) => Reviewer.findOne(mobileQuery(mobile)),
  preview: (account) => ({
    name: account.name,
    avatar: account.avatarUrl || '',
    location: [account.city, account.state].filter(Boolean).join(', '),
    memberSince: account.createdAt,
    email: account.email ? account.email.replace(/^(.).*(@.*)$/, '$1•••$2') : '',
  }),
  blocked: (account) => (account.status === 'suspended' ? 'Your account is banned. Contact admin.' : null),
});

module.exports = {
  forgotPasswordSendOtp: reviewerReset.sendOtp,
  forgotPasswordVerifyOtp: reviewerReset.verifyOtp,
  forgotPasswordReset: reviewerReset.reset(Reviewer),
  authReviewer,
  registerReviewer,
  getReviewerProfile,
  getAllReviewers,
  updateReviewerProfile,
  getAssignedArtworks,
  sendOtp,
  verifyOtp,
  changePassword,
  logoutReviewer,
};
