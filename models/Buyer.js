const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const buyerAddressSchema = new mongoose.Schema(
  {
    label: { type: String, default: 'Home' },
    recipient: { type: String, required: true },
    phone: { type: String, default: '' },
    line1: { type: String, required: true },
    line2: { type: String, default: '' },
    city: { type: String, required: true },
    state: { type: String, default: '' },
    postalCode: { type: String, required: true },
    country: { type: String, default: 'United States' },
    isDefaultShipping: { type: Boolean, default: false },
    isDefaultBilling: { type: Boolean, default: false },
  },
  { _id: true }
);

const buyerCartLineSchema = new mongoose.Schema(
  {
    // Artwork is one-of-a-kind stock, so a cart line is the artwork itself with a
    // quantity of always 1. Keeping only the reference means the cart can never
    // show a stale price or a piece that has already sold.
    artwork: { type: mongoose.Schema.Types.ObjectId, ref: 'Artwork', required: true },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const buyerSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  phone: { type: String },
  role: { type: String, default: 'buyer' },
  avatar: { type: String, default: '' },
  addresses: { type: [buyerAddressSchema], default: [] },
  savedArtworks: { type: [mongoose.Schema.Types.ObjectId], ref: 'Artwork', default: [] },
  cart: { type: [buyerCartLineSchema], default: [] },
  newsletterOptIn: { type: Boolean, default: false },
  isBlocked: { type: Boolean, default: false },
}, { timestamps: true });

buyerSchema.index({ 'cart.artwork': 1 });

// Hash password before saving
buyerSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

// Compare password method
buyerSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

module.exports = mongoose.model('Buyer', buyerSchema);
