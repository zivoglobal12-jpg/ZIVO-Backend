const jwt = require('jsonwebtoken');
const Reviewer = require('../models/Reviewer');
const Artwork = require('../models/Artwork');
const cloudinary = require('cloudinary').v2;
const nodemailer = require('nodemailer');

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// In-memory OTP store (email -> { otp, expiresAt })
const otpStore = {};

// Nodemailer transporter
const transporter = nodemailer.createTransport({
  service: 'gmail',
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.SMTP_PORT) || 587,
  secure: process.env.SMTP_SECURE === 'true',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
  tls: {
    rejectUnauthorized: false,
  },
});

const sendOtp = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ success: false, message: 'Email is required' });

    const otp = Math.floor(1000 + Math.random() * 9000).toString(); // 4-digit OTP
    const expiresAt = Date.now() + 5 * 60 * 1000; // 5 minutes (300 seconds)
    otpStore[email] = { otp, expiresAt };

    await transporter.sendMail({
      from: process.env.SMTP_FROM || '"Ziho" <no-reply@ziho.com>',
      to: email,
      subject: 'Ziho Reviewer — Your Email Verification Code',
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: auto; padding: 32px; background: #f9f9f9; border-radius: 12px;">
          <h2 style="color: #1A1A2E; margin-bottom: 8px;">Verify Your Email</h2>
          <p style="color: #555; margin-bottom: 24px;">Use the code below to verify your reviewer email address for Ziho. It expires in 5 minutes.</p>
          <div style="font-size: 42px; font-weight: 800; letter-spacing: 16px; color: #C5A059; text-align: center; padding: 24px; background: #fff; border-radius: 8px; border: 2px dashed #C5A059;">
            ${otp}
          </div>
          <p style="color: #888; font-size: 12px; margin-top: 24px; text-align: center;">If you didn't request this, you can safely ignore this email.</p>
        </div>
      `,
    });

    res.json({ success: true, message: 'OTP sent to your email address.' });
  } catch (error) {
    console.error('Error sending OTP:', error);
    res.status(500).json({ success: false, message: 'Failed to send OTP. Please try again.' });
  }
};

const verifyOtp = async (req, res) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) return res.status(400).json({ success: false, message: 'Email and OTP are required' });

    const record = otpStore[email];
    if (!record) return res.status(400).json({ success: false, message: 'No OTP found. Please request a new one.' });
    if (Date.now() > record.expiresAt) {
      delete otpStore[email];
      return res.status(400).json({ success: false, message: 'OTP has expired. Please request a new one.' });
    }
    if (record.otp !== otp) return res.status(400).json({ success: false, message: 'Incorrect OTP. Please try again.' });

    delete otpStore[email]; // OTP consumed
    res.json({ success: true, message: 'Email verified successfully.' });
  } catch (error) {
    console.error('Error verifying OTP:', error);
    res.status(500).json({ success: false, message: 'Server error during OTP verification.' });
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
    const reviewer = await Reviewer.findOne({
      $or: [{ email: identifier }, { mobileNumber: identifier }]
    });

    if (!reviewer) {
      return res.status(404).json({ success: false, message: 'Account not found. Email or phone is not registered.' });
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
  const { name, email, mobileNumber, password } = req.body;
  const city = String(req.body.city || '').trim().slice(0, 80);
  const state = String(req.body.state || '').trim().slice(0, 80);
  const location = [city, state].filter(Boolean).join(', ');

  try {
    const reviewerExists = await Reviewer.findOne({ email });

    if (reviewerExists) {
      if (reviewerExists.status === 'rejected') {
        reviewerExists.name = name;
        reviewerExists.email = email;
        if (mobileNumber) reviewerExists.mobileNumber = mobileNumber;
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

      let errorMessage = 'Reviewer already exists.';
      if (reviewerExists.email === email) {
        errorMessage = 'Email already exists.';
      }

      return res.status(400).json({ success: false, message: errorMessage });
    }

    const reviewerData = { name, email, password, city, state, location };
    if (mobileNumber) reviewerData.mobileNumber = mobileNumber;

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

module.exports = {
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
