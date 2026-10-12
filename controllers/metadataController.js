const Metadata = require('../models/Metadata');
const cloudinary = require('cloudinary').v2;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// Helper function to upload image to Cloudinary if it's base64 or file
const uploadToCloudinary = async (imgStr) => {
  if (!imgStr) return '';
  if (imgStr.startsWith('http://') || imgStr.startsWith('https://')) return imgStr;
  try {
    const result = await cloudinary.uploader.upload(imgStr, {
      folder: 'kalivo/categories',
    });
    return result.secure_url;
  } catch (err) {
    console.error('Cloudinary upload error:', err);
    throw err;
  }
};

// @desc    Get all metadata (filtered by type if provided)
// @route   GET /api/metadata
// @access  Public / Sellers / Admins
exports.getMetadata = async (req, res) => {
  try {
    const { type } = req.query;
    const filter = { isActive: true };
    if (type) {
      filter.type = type;
    }
    const metadata = await Metadata.find(filter).sort({ createdAt: -1 });
    res.status(200).json({ success: true, data: metadata });
  } catch (error) {
    console.error('Error fetching metadata:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Get all metadata including inactive (Admin only)
// @route   GET /api/metadata/all
// @access  Private (Admin)
exports.getAllMetadataAdmin = async (req, res) => {
  try {
    const { type, search, page = 1, limit = 10 } = req.query;
    const filter = {};
    if (type) filter.type = type;

    if (search) {
      filter.label = { $regex: search, $options: 'i' };
    }

    const pageNum = parseInt(page, 10);
    const limitNum = parseInt(limit, 10);
    const skip = (pageNum - 1) * limitNum;

    const total = await Metadata.countDocuments(filter);
    const metadata = await Metadata.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum);

    res.status(200).json({
      success: true,
      data: metadata,
      pagination: {
        total,
        page: pageNum,
        pages: Math.ceil(total / limitNum),
        limit: limitNum
      }
    });
  } catch (error) {
    console.error('Error fetching all metadata:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Create new metadata option
// @route   POST /api/metadata
// @access  Private (Admin)
exports.createMetadata = async (req, res) => {
  try {
    const { type, label, value, imageUrl, isActive } = req.body;
    if (!type || !label || !value) {
      return res.status(400).json({ success: false, message: 'Please provide type, label, and value' });
    }

    const existing = await Metadata.findOne({ type, value });
    if (existing) {
      return res.status(400).json({ success: false, message: `Option with value '${value}' already exists for type '${type}'` });
    }

    let finalImageUrl = '';
    if (imageUrl) {
      finalImageUrl = await uploadToCloudinary(imageUrl);
    }

    const metadata = await Metadata.create({ type, label, value, imageUrl: finalImageUrl, isActive });
    res.status(201).json({ success: true, data: metadata });
  } catch (error) {
    console.error('Error creating metadata:', error);
    res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// @desc    Update metadata option
// @route   PUT /api/metadata/:id
// @access  Private (Admin)
exports.updateMetadata = async (req, res) => {
  try {
    const { label, value, imageUrl, isActive } = req.body;

    const metadata = await Metadata.findById(req.params.id);
    if (!metadata) {
      return res.status(404).json({ success: false, message: 'Metadata option not found' });
    }

    if (label) metadata.label = label;
    if (value) metadata.value = value;
    if (typeof imageUrl === 'string') {
      metadata.imageUrl = await uploadToCloudinary(imageUrl);
    }
    if (typeof isActive === 'boolean') metadata.isActive = isActive;

    await metadata.save();
    res.status(200).json({ success: true, data: metadata });
  } catch (error) {
    console.error('Error updating metadata:', error);
    res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// @desc    Delete metadata option
// @route   DELETE /api/metadata/:id
// @access  Private (Admin)
exports.deleteMetadata = async (req, res) => {
  try {
    const metadata = await Metadata.findById(req.params.id);
    if (!metadata) {
      return res.status(404).json({ success: false, message: 'Metadata option not found' });
    }
    await metadata.deleteOne();
    res.status(200).json({ success: true, message: 'Metadata deleted' });
  } catch (error) {
    console.error('Error deleting metadata:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
