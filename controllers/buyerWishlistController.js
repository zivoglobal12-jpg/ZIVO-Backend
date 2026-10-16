const Artwork = require('../models/Artwork');
const { getRate, toBuyerArtwork } = require('../utils/currency');
const Buyer = require('../models/Buyer');
const { BUYER_PROJECTION, VISIBLE_STATUSES } = require('../utils/buyerProjection');

/**
 * @desc    Saved artworks
 * @route   GET /api/buyer/wishlist
 * @access  Private (buyer)
 */
exports.getWishlist = async (req, res) => {
  try {
    const ids = req.buyer.savedArtworks;
    const artworks = await Artwork.find({ _id: { $in: ids }, status: { $in: VISIBLE_STATUSES } })
      .select(BUYER_PROJECTION)
      .populate('sellerId', 'name avatar city state');

    const rate = await getRate();
    // Preserve the order the buyer saved them in; $in returns insertion order.
    const byId = new Map(artworks.map((a) => {
      const item = toBuyerArtwork(a.toObject(), rate);
      item.isSaved = true;
      item.isAvailable = item.status === 'active';
      return [String(item._id), item];
    }));
    const ordered = ids.map((id) => byId.get(String(id))).filter(Boolean);

    res.status(200).json({ success: true, data: ordered, count: ordered.length });
  } catch (error) {
    console.error('Error fetching wishlist:', error);
    res.status(500).json({ success: false, message: 'Failed to load wishlist' });
  }
};

/**
 * @desc    Save an artwork
 * @route   POST /api/buyer/wishlist
 * @access  Private (buyer)
 */
exports.addToWishlist = async (req, res) => {
  try {
    const { artworkId } = req.body;
    if (!artworkId) {
      return res.status(400).json({ success: false, message: 'artworkId is required' });
    }

    const artwork = await Artwork.findOne({ _id: artworkId, status: { $in: VISIBLE_STATUSES } }).select('_id');
    if (!artwork) {
      return res.status(404).json({ success: false, message: 'Artwork is not available' });
    }

    await Buyer.updateOne(
      { _id: req.buyer._id },
      { $addToSet: { savedArtworks: artwork._id } }
    );

    const buyer = await Buyer.findById(req.buyer._id).select('savedArtworks');
    res.status(200).json({ success: true, data: buyer.savedArtworks, count: buyer.savedArtworks.length });
  } catch (error) {
    console.error('Error saving artwork:', error);
    res.status(500).json({ success: false, message: 'Failed to save artwork' });
  }
};

/**
 * @desc    Remove an artwork from the wishlist
 * @route   DELETE /api/buyer/wishlist/:artworkId
 * @access  Private (buyer)
 */
exports.removeFromWishlist = async (req, res) => {
  try {
    await Buyer.updateOne(
      { _id: req.buyer._id },
      { $pull: { savedArtworks: req.params.artworkId } }
    );

    const buyer = await Buyer.findById(req.buyer._id).select('savedArtworks');
    res.status(200).json({ success: true, data: buyer.savedArtworks, count: buyer.savedArtworks.length });
  } catch (error) {
    console.error('Error removing saved artwork:', error);
    res.status(500).json({ success: false, message: 'Failed to remove artwork' });
  }
};
