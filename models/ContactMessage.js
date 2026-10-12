const mongoose = require('mongoose');

const contactMessageSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    phone: { type: String, default: '' },
    topic: { type: String, default: 'General' },
    message: { type: String, required: true },
    status: { type: String, enum: ['new', 'handled', 'archived'], default: 'new' },
    adminNote: { type: String, default: '' },
    handledBy: { type: String, default: '' },
    handledAt: { type: Date, default: null },
  },
  { timestamps: true }
);

contactMessageSchema.statics.STATUSES = ['new', 'handled', 'archived'];

module.exports = mongoose.model('ContactMessage', contactMessageSchema);
