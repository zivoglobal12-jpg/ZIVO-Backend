const Seller = require('../models/Seller');

// @desc    Create a new seller
// @route   POST /api/sellers
// @access  Private (Admin) - DEPRECATED
exports.createSeller = async (req, res) => {
  res.status(403).json({ success: false, message: 'Admins cannot create sellers. Sellers must self-register via the app.' });
};

// @desc    Get all sellers
// @route   GET /api/sellers
// @access  Private (Admin)
exports.getSellers = async (req, res) => {
  try {
    const { page = 1, limit = 10, search, location, category, status, kycStatus, exportAll } = req.query;

    const query = {};

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        { phone: { $regex: search, $options: 'i' } }
      ];
    }

    if (location && location !== 'ALL') query.location = location;
    if (category && category !== 'ALL') query.category = category;
    if (status && status !== 'ALL') query.status = status;
    if (kycStatus && kycStatus !== 'ALL') query.kycStatus = kycStatus;

    if (exportAll === 'true') {
      const sellers = await Seller.find(query).sort({ joinedDate: -1 });
      return res.status(200).json({ success: true, data: sellers });
    }

    const parsedPage = parseInt(page);
    const parsedLimit = parseInt(limit);
    const skip = (parsedPage - 1) * parsedLimit;

    const total = await Seller.countDocuments(query);
    const sellers = await Seller.find(query).sort({ joinedDate: -1 }).skip(skip).limit(parsedLimit);

    res.status(200).json({
      success: true,
      data: sellers,
      pagination: {
        total,
        page: parsedPage,
        pages: Math.ceil(total / parsedLimit),
        limit: parsedLimit
      }
    });
  } catch (error) {
    console.error('Error fetching sellers:', error);
    res.status(500).json({ success: false, message: 'Server error fetching sellers' });
  }
};

// @desc    Get a single seller by ID
// @route   GET /api/sellers/:id
// @access  Private (Admin)
exports.getSellerById = async (req, res) => {
  try {
    const seller = await Seller.findById(req.params.id);
    if (!seller) {
      return res.status(404).json({ success: false, message: 'Seller not found' });
    }
    res.status(200).json({ success: true, data: seller });
  } catch (error) {
    console.error('Error fetching seller by ID:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Update a seller (Only status updates allowed for admins)
// @route   PUT /api/sellers/:id
// @access  Private (Admin)
exports.updateSeller = async (req, res) => {
  try {
    const { status } = req.body;

    // Only allow updating status
    if (!status) {
      return res.status(403).json({ success: false, message: 'Admins can only update seller status.' });
    }

    const seller = await Seller.findByIdAndUpdate(
      req.params.id,
      { status },
      { new: true }
    );

    if (!seller) {
      return res.status(404).json({ success: false, message: 'Seller not found' });
    }

    res.status(200).json({ success: true, data: seller });
  } catch (error) {
    console.error('Error updating seller:', error);
    res.status(500).json({ success: false, message: 'Server error updating seller' });
  }
};

// @desc    Delete a seller
// @route   DELETE /api/sellers/:id
// @access  Private (Admin)
exports.deleteSeller = async (req, res) => {
  try {
    const seller = await Seller.findById(req.params.id);

    if (!seller) {
      return res.status(404).json({ success: false, message: 'Seller not found' });
    }

    await Seller.deleteOne({ _id: req.params.id });

    res.status(200).json({ success: true, message: 'Seller removed' });
  } catch (error) {
    console.error('Error deleting seller:', error);
    res.status(500).json({ success: false, message: 'Server error deleting seller' });
  }
};

// @desc    Update seller KYC document status
// @route   PATCH /api/sellers/:id/kyc
// @access  Private (Admin)
exports.updateKYCStatus = async (req, res) => {
  try {
    const { documentType, status, documentData } = req.body;
    // documentType can be 'idProof', 'artCertificate', 'bankDetails'
    // status can be 'approved', 'rejected', 'pending'

    let seller = await Seller.findById(req.params.id);
    if (!seller) {
      return res.status(404).json({ success: false, message: 'Seller not found' });
    }

    if (!['idProof', 'artCertificate', 'bankDetails'].includes(documentType)) {
      return res.status(400).json({ success: false, message: 'Invalid document type' });
    }

    if (!seller.documents) {
      seller.documents = {};
    }
    if (!seller.documents[documentType]) {
      seller.documents[documentType] = {};
    }

    // Update specific document
    if (documentData) {
      // If data like URL/name is provided, update it
      seller.documents[documentType] = { ...seller.documents[documentType], ...documentData, status };
    } else {
      // Just update status
      seller.documents[documentType].status = status;
    }

    // Auto-update overall kycStatus based on all documents
    const docStatus = seller.documents;
    if (docStatus.idProof?.status === 'approved' &&
      docStatus.artCertificate?.status === 'approved' &&
      docStatus.bankDetails?.status === 'approved') {
      seller.kycStatus = 'verified';
      if (seller.status === 'pending') {
        seller.status = 'active';
      }
    } else if (docStatus.idProof?.status === 'rejected' ||
      docStatus.artCertificate?.status === 'rejected' ||
      docStatus.bankDetails?.status === 'rejected') {
      seller.kycStatus = 'action_required';
    } else {
      seller.kycStatus = 'pending';
    }

    await seller.save();

    res.status(200).json({ success: true, data: seller });
  } catch (error) {
    console.error('Error updating KYC status:', error);
    res.status(500).json({ success: false, message: 'Server error updating KYC status', error: error.message, stack: error.stack });
  }
};

// @desc    Send Aadhaar OTP
// @route   POST /api/sellers/:id/kyc/aadhaar/send-otp
// @access  Private (Admin)
exports.sendAadhaarOTP = async (req, res) => {
  try {
    const { aadhaarNumber } = req.body;

    if (!aadhaarNumber || aadhaarNumber.length !== 12) {
      return res.status(400).json({ success: false, message: 'Valid 12-digit Aadhaar number required' });
    }

    const seller = await Seller.findById(req.params.id);
    if (!seller) {
      return res.status(404).json({ success: false, message: 'Seller not found' });
    }

    // Simulate sending OTP
    console.log(`Dummy OTP 123456 sent for Aadhaar: ${aadhaarNumber}`);

    res.status(200).json({ success: true, message: 'OTP sent successfully' });
  } catch (error) {
    console.error('Error sending Aadhaar OTP:', error);
    res.status(500).json({ success: false, message: 'Server error sending OTP' });
  }
};

// @desc    Verify Aadhaar OTP
// @route   POST /api/sellers/:id/kyc/aadhaar/verify-otp
// @access  Private (Admin)
exports.verifyAadhaarOTP = async (req, res) => {
  try {
    const { aadhaarNumber, otp } = req.body;

    if (otp !== '123456') {
      return res.status(400).json({ success: false, message: 'Invalid OTP' });
    }

    let seller = await Seller.findById(req.params.id);
    if (!seller) {
      return res.status(404).json({ success: false, message: 'Seller not found' });
    }

    if (!seller.documents) seller.documents = {};
    if (!seller.documents.idProof) seller.documents.idProof = {};

    seller.documents.idProof.aadhaarNumber = aadhaarNumber;
    seller.documents.idProof.status = 'approved';

    // Auto-update overall kycStatus based on all documents
    const docStatus = seller.documents;
    if (docStatus.idProof?.status === 'approved' &&
      docStatus.artCertificate?.status === 'approved' &&
      docStatus.bankDetails?.status === 'approved') {
      seller.kycStatus = 'verified';
      if (seller.status === 'pending') {
        seller.status = 'active';
      }
    } else if (docStatus.idProof?.status === 'rejected' ||
      docStatus.artCertificate?.status === 'rejected' ||
      docStatus.bankDetails?.status === 'rejected') {
      seller.kycStatus = 'action_required';
    } else {
      seller.kycStatus = 'pending';
    }

    await seller.save();

    res.status(200).json({ success: true, message: 'Aadhaar verified successfully', data: seller });
  } catch (error) {
    console.error('Error verifying Aadhaar OTP:', error);
    res.status(500).json({ success: false, message: 'Server error verifying OTP' });
  }
};
