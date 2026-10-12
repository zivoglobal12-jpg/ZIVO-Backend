const BuyerOffer = require('../models/BuyerOffer');
const cloudinary = require('cloudinary').v2;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const uploadToCloudinary = async (imgStr) => {
  if (!imgStr) return '';
  if (imgStr.startsWith('http://') || imgStr.startsWith('https://')) return imgStr;
  try {
    const result = await cloudinary.uploader.upload(imgStr, {
      folder: 'kalivo/offers',
    });
    return result.secure_url;
  } catch (err) {
    console.error('Cloudinary upload error:', err);
    throw err;
  }
};

/**
 * Resolve an image field: keep an existing URL when the client echoes the
 * current one back, upload a data URI, and never write a raw base64 blob into
 * the document — a storefront banner is read on every home page load.
 */
async function resolveImage(incoming, existing) {
  if (incoming === undefined) return existing;
  if (!incoming || incoming.startsWith('http://') || incoming.startsWith('https://')) return incoming;
  return uploadToCloudinary(incoming);
}

// Public route to get the active offers (for slider)
exports.getActiveOffer = async (req, res) => {
  try {
    const offers = await BuyerOffer.find({ isActive: true }).sort({ createdAt: -1 }).limit(5);
    res.json({ success: true, data: offers });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Admin route to get all offers
exports.getOffers = async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
    const page = Math.max(Number(req.query.page) || 1, 1);
    const filter = {};
    if (req.query.isActive === 'true') filter.isActive = true;
    if (req.query.isActive === 'false') filter.isActive = false;

    const [total, offers] = await Promise.all([
      BuyerOffer.countDocuments(filter),
      BuyerOffer.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    ]);

    res.json({
      success: true,
      data: offers,
      pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Admin route to create a promotion
exports.createOffer = async (req, res) => {
  try {
    const title = String(req.body.title || '').trim();
    if (!title) {
      return res.status(400).json({ success: false, message: 'A promotion title is required' });
    }

    const offer = await BuyerOffer.create({
      title,
      description: String(req.body.description || '').trim(),
      imageUrl: await resolveImage(req.body.imageUrl, ''),
      link: String(req.body.link || '').trim(),
      isActive: req.body.isActive === undefined ? true : !!req.body.isActive,
    });

    res.status(201).json({ success: true, data: offer });
  } catch (error) {
    console.error('Error creating promotion:', error);
    res.status(500).json({ success: false, message: 'Failed to create promotion' });
  }
};

// Admin route to update a promotion
exports.updateOffer = async (req, res) => {
  try {
    const existing = await BuyerOffer.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Promotion not found' });
    }

    // Whitelisted rather than handing req.body to the driver: an unvalidated
    // pass-through lets a caller overwrite any field on the document.
    const updates = {};
    if (req.body.title !== undefined) {
      const title = String(req.body.title).trim();
      if (!title) return res.status(400).json({ success: false, message: 'A promotion title is required' });
      updates.title = title;
    }
    if (req.body.description !== undefined) updates.description = String(req.body.description).trim();
    if (req.body.link !== undefined) updates.link = String(req.body.link).trim();
    if (req.body.isActive !== undefined) updates.isActive = !!req.body.isActive;
    if (req.body.imageUrl !== undefined) {
      updates.imageUrl = await resolveImage(req.body.imageUrl, existing.imageUrl);
    }

    const offer = await BuyerOffer.findByIdAndUpdate(req.params.id, { $set: updates }, { new: true });
    res.json({ success: true, data: offer });
  } catch (error) {
    console.error('Error updating promotion:', error);
    res.status(500).json({ success: false, message: 'Failed to update promotion' });
  }
};

/**
 * @desc    Delete a promotion
 * @route   DELETE /api/buyer-offers/:id
 */
exports.deleteOffer = async (req, res) => {
  try {
    const offer = await BuyerOffer.findByIdAndDelete(req.params.id);
    if (!offer) return res.status(404).json({ success: false, message: 'Promotion not found' });
    res.json({ success: true, message: 'Promotion deleted' });
  } catch (error) {
    console.error('Error deleting promotion:', error);
    res.status(500).json({ success: false, message: 'Failed to delete promotion' });
  }
};
