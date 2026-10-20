const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const adminSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
  },
  email: {
    type: String,
    required: true,
    unique: true,
  },
  password: {
    type: String,
    required: true,
  },
  // superadmin: the whole SELL panel. buyer_admin: a sub-admin limited to the
  // buyer storefront (orders, returns, coupons, site pages). employee: only the
  // pages in `permissions`, assigned by the main admin; see authMiddleware.
  role: {
    type: String,
    enum: ['superadmin', 'buyer_admin', 'employee'],
    default: 'superadmin',
  },
  /** Employee only: page ids from utils/adminPages. */
  permissions: {
    type: [String],
    default: [],
  },
  mobile: {
    type: String,
    default: '',
  },
  /** When the employee's email was confirmed by OTP at creation. */
  emailVerifiedAt: {
    type: Date,
    default: null,
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Admin',
    default: null,
  },
  isActive: {
    type: Boolean,
    default: true,
  },
  lastLoginAt: {
    type: Date,
    default: null,
  },
  avatarUrl: {
    type: String,
    default: 'https://i.pravatar.cc/150?u=admin',
  }
}, { timestamps: true });

// Hash password before saving
adminSchema.pre('save', async function () {
  // Mongoose 9 passes no `next` to pre hooks; returning early is what keeps a
  // save of any other field from re-hashing the stored hash.
  if (!this.isModified('password')) return;
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

// Method to compare entered password with hashed password
adminSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

const Admin = mongoose.model('Admin', adminSchema);
module.exports = Admin;
