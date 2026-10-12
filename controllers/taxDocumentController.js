const TaxDocument = require('../models/TaxDocument');
const Seller = require('../models/Seller');

// Create tax document (Admin route)
exports.createTaxDocument = async (req, res) => {
  try {
    const { title, pdfUrl, fileSize, category, sellerId } = req.body;

    if (!title || !pdfUrl) {
      return res.status(400).json({ success: false, message: 'Title and PDF URL / base64 are required' });
    }

    const doc = await TaxDocument.create({
      title,
      pdfUrl,
      fileSize: fileSize || '1.2 MB',
      category: category || 'Tax Payout Statement',
      sellerId: sellerId || null
    });

    return res.status(201).json({
      success: true,
      message: 'Tax & Escrow PDF created successfully',
      data: doc
    });
  } catch (error) {
    console.error('Error creating tax document:', error);
    return res.status(500).json({ success: false, message: 'Failed to create tax document', error: error.message });
  }
};

// Get tax documents for seller (Seller route)
exports.getSellerTaxDocuments = async (req, res) => {
  try {
    const sellerId = req.seller ? req.seller._id : null;

    // Fetch documents assigned specifically to this seller OR global documents (sellerId = null)
    const filter = sellerId 
      ? { $or: [{ sellerId: sellerId }, { sellerId: null }] }
      : { sellerId: null };

    const docs = await TaxDocument.find(filter).sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      data: docs
    });
  } catch (error) {
    console.error('Error fetching tax documents:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch tax documents', error: error.message });
  }
};

// Get all tax documents (Admin route)
exports.getAllTaxDocumentsAdmin = async (req, res) => {
  try {
    const docs = await TaxDocument.find().populate('sellerId', 'name email').sort({ createdAt: -1 });
    return res.status(200).json({
      success: true,
      data: docs
    });
  } catch (error) {
    console.error('Error fetching admin tax documents:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch tax documents', error: error.message });
  }
};

// Delete tax document (Admin route)
exports.deleteTaxDocument = async (req, res) => {
  try {
    const { id } = req.params;
    await TaxDocument.findByIdAndDelete(id);
    return res.status(200).json({
      success: true,
      message: 'Tax document deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting tax document:', error);
    return res.status(500).json({ success: false, message: 'Failed to delete tax document', error: error.message });
  }
};

// Download / View Tax Document PDF (Public/Seller Endpoint)
exports.downloadTaxDocument = async (req, res) => {
  try {
    const { id } = req.params;
    const doc = await TaxDocument.findById(id);

    if (!doc || !doc.pdfUrl) {
      return res.status(404).send('Tax document PDF not found');
    }

    // If it is a web URL, redirect directly
    if (doc.pdfUrl.startsWith('http://') || doc.pdfUrl.startsWith('https://')) {
      return res.redirect(doc.pdfUrl);
    }

    // If it is a base64 data URI
    if (doc.pdfUrl.startsWith('data:')) {
      const parts = doc.pdfUrl.split(';base64,');
      const contentType = parts[0].replace('data:', '') || 'application/pdf';
      const imgBuffer = Buffer.from(parts[1], 'base64');

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `inline; filename="${doc.title.replace(/[^a-zA-Z0-9]/g, '_')}.pdf"`);
      return res.send(imgBuffer);
    }

    return res.redirect(doc.pdfUrl);
  } catch (error) {
    console.error('Error serving tax PDF:', error);
    return res.status(500).send('Error serving PDF document');
  }
};
