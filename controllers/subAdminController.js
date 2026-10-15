const Admin = require('../models/Admin');

/**
 * Buyer Admin accounts: sub-admins who sign in on the Buyer login page and see
 * only the buyer storefront pages. Managed by the main admin.
 *
 * @route /api/admin/sub-admins (protect + requireSuperadmin)
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function serialize(admin) {
  return {
    id: String(admin._id),
    name: admin.name,
    email: admin.email,
    role: admin.role,
    isActive: admin.isActive !== false,
    lastLoginAt: admin.lastLoginAt || null,
    createdAt: admin.createdAt,
  };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

exports.listSubAdmins = async (req, res) => {
  try {
    const admins = await Admin.find({ role: 'buyer_admin' }).sort({ createdAt: -1 }).select('-password');
    res.json({ success: true, data: admins.map(serialize) });
  } catch (error) {
    console.error('Error listing sub-admins:', error);
    res.status(500).json({ success: false, message: 'Failed to load buyer admins' });
  }
};

exports.createSubAdmin = async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!name) return res.status(400).json({ success: false, message: 'Name is required' });
    if (!EMAIL.test(email)) return res.status(400).json({ success: false, message: 'Enter a valid email' });
    if (password.length < 8) {
      return res.status(400).json({ success: false, message: 'The password must be at least 8 characters' });
    }
    if (await Admin.exists({ email: new RegExp(`^${escapeRegex(email)}$`, 'i') })) {
      return res.status(409).json({ success: false, message: 'An admin account with this email already exists' });
    }

    const admin = await Admin.create({ name, email, password, role: 'buyer_admin', isActive: true });
    res.status(201).json({ success: true, message: 'Buyer admin created', data: serialize(admin) });
  } catch (error) {
    console.error('Error creating sub-admin:', error);
    res.status(500).json({ success: false, message: 'Failed to create the buyer admin' });
  }
};

exports.updateSubAdmin = async (req, res) => {
  try {
    const admin = await Admin.findOne({ _id: req.params.id, role: 'buyer_admin' });
    if (!admin) return res.status(404).json({ success: false, message: 'Buyer admin not found' });

    if (req.body.name !== undefined) {
      const name = String(req.body.name).trim();
      if (!name) return res.status(400).json({ success: false, message: 'Name cannot be empty' });
      admin.name = name;
    }
    if (req.body.isActive !== undefined) admin.isActive = Boolean(req.body.isActive);
    if (req.body.password) {
      if (String(req.body.password).length < 8) {
        return res.status(400).json({ success: false, message: 'The password must be at least 8 characters' });
      }
      admin.password = String(req.body.password);
    }

    await admin.save();
    res.json({ success: true, message: 'Buyer admin updated', data: serialize(admin) });
  } catch (error) {
    console.error('Error updating sub-admin:', error);
    res.status(500).json({ success: false, message: 'Failed to update the buyer admin' });
  }
};

exports.deleteSubAdmin = async (req, res) => {
  try {
    const result = await Admin.deleteOne({ _id: req.params.id, role: 'buyer_admin' });
    if (!result.deletedCount) return res.status(404).json({ success: false, message: 'Buyer admin not found' });
    res.json({ success: true, message: 'Buyer admin removed' });
  } catch (error) {
    console.error('Error deleting sub-admin:', error);
    res.status(500).json({ success: false, message: 'Failed to remove the buyer admin' });
  }
};
