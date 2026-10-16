const mongoose = require('mongoose');

/**
 * Someone who collects artworks from sellers. For now these are managed in the
 * admin panel and driven through the development-only courier interface; a
 * real courier provider can later be mapped onto `externalRef`.
 */
const deliveryPersonSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    email: { type: String, default: '', trim: true, lowercase: true },
    vehicle: { type: String, default: '', trim: true },
    zone: { type: String, default: '', trim: true },
    isActive: { type: Boolean, default: true, index: true },
    /** Created by the admin as a stand-in for a real courier account. */
    isMock: { type: Boolean, default: true },
    externalRef: { type: String, default: '' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('DeliveryPerson', deliveryPersonSchema);
