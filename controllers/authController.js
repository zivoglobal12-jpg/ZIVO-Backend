const jwt = require('jsonwebtoken');
const Admin = require('../models/Admin');
const { accessFor } = require('./employeeController');
const AuditLog = require('../models/AuditLog');
const { storeImage } = require('../utils/cloudinary');
const { serializeLog } = require('./adminInsightsController');

const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: '30d',
  });
};

// @desc    Auth admin & get token
// @route   POST /api/auth/login
// @access  Public
const authAdmin = async (req, res) => {
  const { email, password } = req.body;
  // 'buyer' is the Buyer Admin login page; anything else is the main panel login.
  const portal = req.body.portal === 'buyer' ? 'buyer' : 'main';

  try {
    // Case-insensitive: older accounts were stored with whatever casing was typed.
    const typed = String(email || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const admin = typed ? await Admin.findOne({ email: new RegExp(`^${typed}$`, 'i') }) : null;

    if (!admin) {
      return res.status(404).json({ success: false, message: 'Account not found. This email is not registered.' });
    }

    if (!(await admin.matchPassword(password))) {
      return res.status(401).json({ success: false, message: 'Invalid password. Please check your password.' });
    }

    if (admin.isActive === false) {
      return res.status(403).json({ success: false, message: 'This account has been switched off. Ask the main admin.' });
    }
    // A buyer admin signs in through the Buyer login page only. The main admin
    // may use either page; the buyer page simply opens their buyer workspace.
    // Employees use the main admin login and see only their assigned pages.
    if (portal === 'buyer' && admin.role === 'employee') {
      return res.status(403).json({ success: false, message: 'Employees sign in on the main admin login.' });
    }
    if (portal === 'main' && admin.role === 'buyer_admin') {
      return res.status(403).json({
        success: false,
        message: 'This is a Buyer Admin account. Use the Buyer login.',
        useBuyerLogin: true,
      });
    }

    admin.lastLoginAt = new Date();
    await admin.save();

    res.json({
      success: true,
      token: generateToken(admin._id),
      admin: {
        id: admin._id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        avatarUrl: admin.avatarUrl,
        ...accessFor(admin),
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Get admin profile
// @route   GET /api/auth/profile
// @access  Private
const getAdminProfile = async (req, res) => {
  try {
    const admin = await Admin.findById(req.admin._id);

    if (admin) {
      res.json({
        success: true,
        admin: {
          id: admin._id,
          name: admin.name,
          email: admin.email,
          role: admin.role,
          avatarUrl: admin.avatarUrl,
          avatar: admin.avatarUrl,
          mobile: admin.mobile || '',
          createdAt: admin.createdAt,
          lastLoginAt: admin.lastLoginAt,
          ...accessFor(admin),
        }
      });
    } else {
      res.status(404).json({ success: false, message: 'Admin not found' });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Logout admin
// @route   POST /api/auth/logout
// @access  Public
const logoutAdmin = async (req, res) => {
  res.json({ success: true, message: 'Logged out successfully' });
};

// @desc    Update admin password
// @route   POST /api/auth/change-password
// @access  Private
const updateAdminPassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ success: false, message: 'Please provide current and new password' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'New password must be at least 6 characters' });
    }

    const admin = await Admin.findById(req.admin._id);
    if (!admin) {
      return res.status(404).json({ success: false, message: 'Admin account not found' });
    }

    const isMatch = await admin.matchPassword(currentPassword);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: 'Current password is incorrect' });
    }

    admin.password = newPassword;
    await admin.save();

    res.json({ success: true, message: 'Password updated successfully' });
  } catch (error) {
    console.error('Error changing admin password:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update own name, mobile and photo
// @route   PUT /api/auth/profile
// @access  Private
const updateAdminProfile = async (req, res) => {
  try {
    const admin = await Admin.findById(req.admin._id);
    if (!admin) return res.status(404).json({ success: false, message: 'Admin account not found' });
    const { name, mobile, avatar } = req.body || {};
    if (name !== undefined) {
      const clean = String(name).trim().slice(0, 80);
      if (clean.length < 2) return res.status(400).json({ success: false, message: 'Enter your name' });
      admin.name = clean;
    }
    if (mobile !== undefined) {
      const digits = String(mobile).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
      if (digits && !/^[6-9]\d{9}$/.test(digits)) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Indian mobile number' });
      admin.mobile = digits;
    }
    if (avatar) {
      admin.avatarUrl = await storeImage(avatar, 'admin-avatars');
    }
    await admin.save();
    res.json({
      success: true,
      message: 'Profile updated',
      admin: {
        id: admin._id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        avatarUrl: admin.avatarUrl,
        avatar: admin.avatarUrl,
        mobile: admin.mobile || '',
        createdAt: admin.createdAt,
        lastLoginAt: admin.lastLoginAt,
        ...accessFor(admin),
      },
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('Error updating admin profile:', error);
    res.status(500).json({ success: false, message: 'Could not update the profile' });
  }
};

// @desc    The signed-in admin's own recent actions (from the audit log)
// @route   GET /api/auth/activity
// @access  Private
const getMyActivity = async (req, res) => {
  try {
    const rows = await AuditLog.find({ actorType: 'admin', actorId: String(req.admin._id) }).sort({ createdAt: -1 }).limit(25).lean();
    const total = await AuditLog.countDocuments({ actorType: 'admin', actorId: String(req.admin._id) });
    res.json({ success: true, data: rows.map(serializeLog), total });
  } catch (error) {
    console.error('Error loading admin activity:', error);
    res.status(500).json({ success: false, message: 'Could not load your activity' });
  }
};

module.exports = { authAdmin, getAdminProfile, logoutAdmin, updateAdminPassword, updateAdminProfile, getMyActivity };
