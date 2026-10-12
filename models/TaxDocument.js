const mongoose = require('mongoose');

const TaxDocumentSchema = new mongoose.Schema({
  title: { type: String, required: true },
  pdfUrl: { type: String, required: true },
  fileSize: { type: String, default: '1.2 MB' },
  category: { type: String, default: 'Tax Payout Statement' },
  sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seller', default: null }, // Null = All Sellers
  createdAt: { type: Date, default: Date.now }
}, { timestamps: true });

TaxDocumentSchema.set('toJSON', {
  virtuals: true,
  transform: (doc, ret) => {
    ret.id = ret._id;
    delete ret._id;
    return ret;
  }
});

module.exports = mongoose.model('TaxDocument', TaxDocumentSchema);
