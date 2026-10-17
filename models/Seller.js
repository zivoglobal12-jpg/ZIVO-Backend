const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const documentSchema = new mongoose.Schema({
  name: { type: String, default: '' },
  url: { type: String, default: '' },
  aadhaarNumber: { type: String, default: '' },
  // Set when the seller confirmed this Aadhaar by UIDAI OTP (only the name is kept from the result).
  verifiedVia: { type: String, enum: ['', 'aadhaar_otp'], default: '' },
  verifiedAt: { type: Date, default: null },
  nameOnRecord: { type: String, default: '' },
  // Verified while AADHAAR_OTP_TEST_MODE was on (no real UIDAI check) — re-verify before going live.
  verifiedInTestMode: { type: Boolean, default: false },
  status: { 
    type: String, 
    enum: ['approved', 'pending', 'rejected', ''],
    default: 'pending'
  }
}, { _id: false });

const bankDetailsSchema = new mongoose.Schema({
  bankName: { type: String, default: '' },
  accountName: { type: String, default: '' },
  accountNo: { type: String, default: '' },
  ifsc: { type: String, default: '' },
  status: { 
    type: String, 
    enum: ['approved', 'pending', 'rejected', ''],
    default: 'pending'
  }
}, { _id: false });

const sellerSchema = new mongoose.Schema({
  name: { type: String, required: true },
  // Optional since sign-up moved to mobile OTP; unique only when present (see index below).
  email: { type: String, default: undefined },
  password: { type: String, required: true, select: false },
  phone: { type: String, required: true, unique: true },
  avatar: { type: String, default: '' },
  location: { type: String, default: '' },
  city: { type: String, default: '' },
  state: { type: String, default: '' },
  category: { type: String, default: 'Independent Artist' },
  artworkCount: { type: Number, default: 0 },
  soldCount: { type: Number, default: 0 },
  earnings: { type: Number, default: 0 },
  rating: { type: Number, default: 0 },
  kycStatus: {
    type: String,
    enum: ['verified', 'pending', 'rejected', 'action_required'],
    default: 'pending'
  },
  status: {
    type: String,
    enum: ['active', 'suspended', 'pending'],
    default: 'pending'
  },
  bio: { type: String, default: '' },
  joinedDate: { type: Date, default: Date.now },
  documents: {
    idProof: { type: documentSchema, default: () => ({}) },
    artCertificate: { type: documentSchema, default: () => ({}) },
    bankDetails: { type: bankDetailsSchema, default: () => ({}) }
  },
  savedArtworks: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Artwork'
  }]
}, { timestamps: true });

// One account per email, but any number of accounts may have none.
sellerSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' } } });

// Ensure virtual fields are serialized
sellerSchema.set('toJSON', {
  virtuals: true,
  transform: (doc, ret) => {
    ret.id = ret._id;
    return ret;
  }
});
sellerSchema.set('toObject', { virtuals: true });

// Hash password before saving
sellerSchema.pre('save', async function () {
  if (!this.isModified('password')) {
    return;
  }
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

// Match password
sellerSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

// Convert _id to id when sending to frontend
sellerSchema.set('toJSON', {
  virtuals: true,
  versionKey: false,
  transform: function (doc, ret) {
    ret.id = ret._id;
    delete ret._id;
  }
});

module.exports = mongoose.model('Seller', sellerSchema);
