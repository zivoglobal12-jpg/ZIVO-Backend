const Artwork = require('../models/Artwork');
const Reviewer = require('../models/Reviewer');
const Seller = require('../models/Seller');

// @desc    Get all artworks (for admin)
// @route   GET /api/admin/artworks
// @access  Private (Admin)
exports.getAllArtworks = async (req, res) => {
  try {
    const { search, category, status } = req.query;
    let filter = {};

    if (search) {
      filter.$or = [
        { title: { $regex: search, $options: 'i' } },
        { artistName: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } }
      ];
    }
    if (category && category !== 'ALL') {
      filter.category = category;
    }
    if (status && status !== 'ALL') {
      filter.status = status;
    }

    const artworks = await Artwork.find(filter)
      .populate('sellerId', 'name email location avatar phone')
      .populate('reviewerId', 'name employeeId avatarUrl')
      .sort({ createdAt: -1 });

    const Metadata = require('../models/Metadata');
    const metadata = await Metadata.find({ type: 'category' });
    const categoryMap = {};
    metadata.forEach(m => categoryMap[m._id.toString()] = m.label);

    const mappedArtworks = artworks.map(a => {
      const artObj = a.toObject();
      if (categoryMap[artObj.category]) {
        artObj.category = categoryMap[artObj.category];
      }
      return artObj;
    });

    res.status(200).json({
      success: true,
      data: mappedArtworks
    });
  } catch (error) {
    console.error('Error fetching artworks for admin:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Update artwork status
// @route   PUT /api/admin/artworks/:id/status
// @access  Private (Admin)
exports.updateArtworkStatus = async (req, res) => {
  try {
    const { status } = req.body;

    // Validate status
    const validStatuses = ['pending_review', 'under_review', 'active', 'sold', 'rejected'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }

    const artwork = await Artwork.findById(req.params.id);

    if (!artwork) {
      return res.status(404).json({ success: false, message: 'Artwork not found' });
    }

    artwork.status = status;
    await artwork.save();

    res.status(200).json({
      success: true,
      message: 'Artwork status updated successfully',
      data: artwork
    });
  } catch (error) {
    console.error('Error updating artwork status:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Assign reviewer to artwork
// @route   PUT /api/admin/artworks/:id/assign
// @access  Private (Admin)
exports.assignReviewer = async (req, res) => {
  try {
    const { reviewerId } = req.body;

    if (!reviewerId) {
      return res.status(400).json({ success: false, message: 'Reviewer ID is required' });
    }

    const artwork = await Artwork.findById(req.params.id);

    if (!artwork) {
      return res.status(404).json({ success: false, message: 'Artwork not found' });
    }

    artwork.reviewerId = reviewerId;
    artwork.status = 'under_review';
    await artwork.save();

    res.status(200).json({
      success: true,
      message: 'Reviewer assigned successfully',
      data: artwork
    });
  } catch (error) {
    console.error('Error assigning reviewer:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Update artwork details
// @route   PUT /api/admin/artworks/:id
// @access  Private (Admin)
exports.updateArtwork = async (req, res) => {
  try {
    const artwork = await Artwork.findById(req.params.id);

    if (!artwork) {
      return res.status(404).json({ success: false, message: 'Artwork not found' });
    }

    const updatableFields = [
      'title', 'artistName', 'category', 'medium', 'year', 'dimensions',
      'description', 'condition', 'provenance', 'certificateNumber', 'notes',
      'price', 'estimatedValue', 'minPrice', 'imageUrl', 'status'
    ];

    updatableFields.forEach(field => {
      if (req.body[field] !== undefined) {
        if (field === 'status') {
          // Map frontend status formats back to backend enums
          let newStatus = req.body[field];
          if (newStatus === 'submitted') newStatus = 'pending_review';
          if (newStatus === 'reviewing') newStatus = 'under_review';
          artwork.status = newStatus;
        } else {
          artwork[field] = req.body[field];
        }
      }
    });

    if (req.body.expectedPrice !== undefined) artwork.price = req.body.expectedPrice;
    if (req.body.sellOffer !== undefined) artwork.estimatedValue = req.body.sellOffer;

    await artwork.save();

    res.status(200).json({
      success: true,
      message: 'Artwork updated successfully',
      data: artwork
    });
  } catch (error) {
    console.error('Error updating artwork:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Update Reviewer Status (Ban/Suspend)
// @route   PUT /api/admin/reviewers/:id/status
// @access  Private (Admin)
exports.updateReviewerStatus = async (req, res) => {
  try {
    const { status } = req.body;
    if (!Reviewer.schema.path('status').enumValues.includes(status)) {
      return res.status(400).json({ success: false, message: `Unknown reviewer status "${status}"` });
    }

    // A single targeted update: no full-document save, and the response never
    // carries the password hash back to the browser.
    const updatedReviewer = await Reviewer.findByIdAndUpdate(
      req.params.id,
      { $set: { status } },
      { returnDocument: 'after', runValidators: true }
    ).select('-password');

    if (!updatedReviewer) {
      return res.status(404).json({ success: false, message: 'Reviewer not found' });
    }
    return res.status(200).json({
      success: true,
      message: `Reviewer status updated to ${status}`,
      data: updatedReviewer,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ success: false, message: 'Server Error', error: error.message });
  }
};

// @desc    Delete Reviewer
// @route   DELETE /api/admin/reviewers/:id
// @access  Private (Admin)
exports.deleteReviewer = async (req, res) => {
  try {
    const reviewer = await Reviewer.findById(req.params.id);

    if (reviewer) {
      await reviewer.deleteOne();
      return res.status(200).json({ success: true, message: 'Reviewer removed' });
    } else {
      return res.status(404).json({ success: false, message: 'Reviewer not found' });
    }
  } catch (error) {
    console.error(error);
    return res.status(500).json({ success: false, message: 'Server Error', error: error.message });
  }
};

// @desc    Delete artwork
// @route   DELETE /api/admin/artworks/:id
// @access  Private (Admin)
exports.deleteArtwork = async (req, res) => {
  try {
    const artwork = await Artwork.findById(req.params.id);

    if (!artwork) {
      return res.status(404).json({ success: false, message: 'Artwork not found' });
    }

    await Artwork.findByIdAndDelete(req.params.id);

    res.status(200).json({
      success: true,
      message: 'Artwork deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting artwork:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Get all sellers
// @route   GET /api/admin/sellers
// @access  Private (Admin)
exports.getAllSellers = async (req, res) => {
  try {
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 10;
    const startIndex = (page - 1) * limit;

    const total = await Seller.countDocuments();
    const sellers = await Seller.find().skip(startIndex).limit(limit);

    res.status(200).json({
      success: true,
      count: sellers.length,
      pagination: { page, limit, total },
      data: sellers
    });
  } catch (error) {
    console.error('Error fetching sellers for admin:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Get single seller
// @route   GET /api/admin/sellers/:id
// @access  Private (Admin)
exports.getSellerById = async (req, res) => {
  try {
    const seller = await Seller.findById(req.params.id);

    if (!seller) {
      return res.status(404).json({ success: false, message: 'Seller not found' });
    }

    res.status(200).json({
      success: true,
      data: seller
    });
  } catch (error) {
    console.error('Error fetching seller for admin:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Update seller
// @route   PUT /api/admin/sellers/:id
// @access  Private (Admin)
exports.updateSeller = async (req, res) => {
  try {
    const seller = await Seller.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true
    });

    if (!seller) {
      return res.status(404).json({ success: false, message: 'Seller not found' });
    }

    res.status(200).json({
      success: true,
      data: seller
    });
  } catch (error) {
    console.error('Error updating seller for admin:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Delete seller
// @route   DELETE /api/admin/sellers/:id
// @access  Private (Admin)
exports.deleteSeller = async (req, res) => {
  try {
    const seller = await Seller.findById(req.params.id);

    if (!seller) {
      return res.status(404).json({ success: false, message: 'Seller not found' });
    }

    await Seller.findByIdAndDelete(req.params.id);

    res.status(200).json({
      success: true,
      message: 'Seller deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting seller:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Get assignments history
// @route   GET /api/admin/assignments-history
// @access  Private (Admin)
exports.getAssignmentsHistory = async (req, res) => {
  try {
    const artworks = await Artwork.find({ reviewerId: { $ne: null } })
      .populate('sellerId', 'name email')
      .populate('reviewerId', 'name employeeId')
      .sort({ updatedAt: -1 });

    res.status(200).json({
      success: true,
      data: artworks
    });
  } catch (error) {
    console.error('Error fetching assignments history:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
