const mongoose = require('mongoose');

const metadataSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ['category', 'medium', 'condition'],
    required: true
  },
  label: { type: String, required: true },
  value: { type: String, required: true },
  imageUrl: { type: String, default: '' },
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.model('Metadata', metadataSchema);

