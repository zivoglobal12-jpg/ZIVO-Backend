const mongoose = require('mongoose');

const AppContentSchema = new mongoose.Schema({
  contentType: {
    type: String,
    enum: ['about', 'help'],
    required: true,
    unique: true
  },
  // Data object holding dynamic fields for either About Zivo or Help & Support
  data: {
    type: mongoose.Schema.Types.Mixed,
    default: {}
  }
}, { timestamps: true });

module.exports = mongoose.model('AppContent', AppContentSchema);
