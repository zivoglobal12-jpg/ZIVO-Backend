const Seller = require('../models/Seller');
const { isValidAadhaar, normaliseAadhaar } = require('../utils/aadhaar');
const jwt = require('jsonwebtoken');
const cloudinary = require('cloudinary').v2;
const nodemailer = require('nodemailer');

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// In-memory OTP store (email -> { otp, expiresAt })
const otpStore = {};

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

// Nodemailer transporter
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT) || 587,
  secure: process.env.SMTP_SECURE === 'true',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

// Helper function to generate JWT
const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: '30d',
  });
};

// @desc    Send OTP to email for registration verification
// @route   POST /api/seller-auth/send-otp
// @access  Public
exports.sendOtp = async (req, res) => {
  try {
    const { email, phone, captchaId, captchaInput } = req.body;
    if (!email) return res.status(400).json({ success: false, message: 'Email is required' });

    // Check if seller already exists with the same email
    const existingSellerEmail = await Seller.findOne({ email: email.trim().toLowerCase() });
    if (existingSellerEmail) {
      return res.status(400).json({ success: false, message: 'An account with this email address already exists. Please log in.' });
    }

    // Check if seller already exists with the same phone
    if (phone) {
      const cleanPhone = phone.replace(/\D/g, '').slice(-10);
      const existingSellerPhone = await Seller.findOne({
        $or: [
          { phone: phone.trim() },
          { phone: cleanPhone },
          { phone: new RegExp(cleanPhone + '$') }
        ]
      });
      if (existingSellerPhone) {
        return res.status(400).json({ success: false, message: 'An account with this phone number already exists. Please log in.' });
      }
    }

    if (captchaId && captchaInput) {
      const isValid = validateCaptchaToken(captchaId, captchaInput);
      if (!isValid) {
        return res.status(400).json({ success: false, message: 'Invalid or expired CAPTCHA code. Please try again.' });
      }
    }

    const otp = Math.floor(1000 + Math.random() * 9000).toString(); // 4-digit OTP
    const expiresAt = Date.now() + 5 * 60 * 1000; // 5 minutes (300 seconds)
    otpStore[email] = { otp, expiresAt };

    await transporter.sendMail({
      from: process.env.SMTP_FROM || '"Kalivo" <no-reply@kalivo.com>',
      to: email,
      subject: 'Kalivo — Your Email Verification Code',
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: auto; padding: 32px; background: #f9f9f9; border-radius: 12px;">
          <h2 style="color: #1A1A2E; margin-bottom: 8px;">Verify Your Email</h2>
          <p style="color: #555; margin-bottom: 24px;">Use the code below to verify your email address for Kalivo. It expires in 5 minutes.</p>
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

// @desc    Verify OTP
// @route   POST /api/seller-auth/verify-otp
// @access  Public
exports.verifyOtp = async (req, res) => {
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

// @desc    Register a new seller
// @route   POST /api/seller-auth/register
// @access  Public
exports.registerSeller = async (req, res) => {
  try {
    const { name, email, password, phone, bankName, accountName, accountNo, ifscCode, aadhaarNumber, bio, city, state } = req.body;

    // Only require core fields — profile details are completed later
    if (!name || !email || !password || !phone) {
      return res.status(400).json({ success: false, message: 'Please provide name, email, password and phone number.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
    }

    // Check if seller already exists with the same email or phone
    let sellerExistsByEmail = await Seller.findOne({ email: email.trim().toLowerCase() });
    if (sellerExistsByEmail) {
      return res.status(400).json({ success: false, message: 'A seller with this email already exists' });
    }

    const cleanPhone = phone.replace(/\D/g, '').slice(-10);
    let sellerExistsByPhone = await Seller.findOne({
      $or: [
        { phone: phone.trim() },
        { phone: cleanPhone },
        { phone: new RegExp(cleanPhone + '$') }
      ]
    });
    if (sellerExistsByPhone) {
      return res.status(400).json({ success: false, message: 'A seller with this phone number already exists' });
    }

    const sellerData = {
      name,
      email,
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
        email: seller.email,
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
    const { email, password, captchaId, captchaInput } = req.body;

    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Please provide email and password' });
    }

    if (captchaId && captchaInput) {
      const isValid = validateCaptchaToken(captchaId, captchaInput);
      if (!isValid) {
        return res.status(400).json({ success: false, message: 'Invalid or expired CAPTCHA code. Please try again.' });
      }
    }

    // Check for seller and explicitly select password field
    const seller = await Seller.findOne({ email }).select('+password');

    if (!seller) {
      return res.status(404).json({ success: false, message: 'Account not found. This email is not registered.' });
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
        email: seller.email,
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
          const digits = normaliseAadhaar(req.body.aadhaarNumber);
          const previous = seller.documents?.idProof || {};
          seller.documents.idProof = {
            ...previous,
            aadhaarNumber: digits,
            // A new number goes back for review; resubmitting the same one keeps its status.
            status: previous.aadhaarNumber === digits ? previous.status || 'pending' : 'pending',
          };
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
