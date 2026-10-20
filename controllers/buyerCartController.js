const Artwork = require('../models/Artwork');
const { getRate, inrToUsd } = require('../utils/currency');
const Buyer = require('../models/Buyer');
const { BUYER_PROJECTION, buyerPriceInr, isBuyable } = require('../utils/buyerProjection');
const { computeAmounts } = require('../utils/pricing');
const { applyCoupon, listPublicCoupons } = require('../utils/coupons');
const { sweepStaleCommerceState } = require('../utils/reservation');

const CART_LIMIT = 24;

/**
 * Cart lines store only an artwork reference, so the cart can never show a stale
 * price or a piece that has already been bought. Anything that is no longer on
 * sale comes back flagged `unavailable` with a reason and is excluded from the
 * subtotal, rather than silently vanishing from under the buyer.
 *
 * @route GET /api/buyer/cart
 */
exports.getCart = async (req, res) => {
  try {
    await sweepStaleCommerceState();

    const buyer = await Buyer.findById(req.buyer._id).select('cart');
    const referencedIds = buyer.cart.map((line) => line.artwork).filter(Boolean);

    // Every status is loaded here, not just the storefront-visible ones: a piece
    // that left sale after being added still has to appear in the cart so the
    // buyer can see it and remove it, rather than losing it silently.
    const artworks = await Artwork.find({ _id: { $in: referencedIds } })
      .select(BUYER_PROJECTION)
      .populate('sellerId', 'name avatar city state');
    const byId = new Map(artworks.map((artwork) => [String(artwork._id), artwork]));

    const missingIds = referencedIds.filter((id) => !byId.has(String(id)));
    const rate = await getRate();
    const lines = [];

    for (const line of buyer.cart) {
      const artwork = byId.get(String(line.artwork));
      if (!artwork) continue;

      const available = isBuyable(artwork);
      lines.push({
        artworkId: String(artwork._id),
        addedAt: line.addedAt,
        available,
        unavailableReason: available
          ? ''
          : artwork.status === 'reserved'
            ? 'On hold for another buyer'
            : artwork.status === 'sold'
              ? 'This artwork has already been sold'
              : 'No longer on sale',
        priceUsd: inrToUsd(buyerPriceInr(artwork), rate),
        title: artwork.title,
        artistName: artwork.artistName,
        category: artwork.category,
        medium: artwork.medium,
        dimensions: artwork.dimensions,
        year: artwork.year,
        imageUrl: artwork.imageUrl,
        seller: artwork.sellerId
          ? { id: String(artwork.sellerId._id), name: artwork.sellerId.name, avatar: artwork.sellerId.avatar }
          : null,
      });
    }

    // Artworks deleted out from under the cart are pruned here, since the lazy
    // sweep is the only reaper this backend has under serverless execution.
    if (missingIds.length) {
      await Buyer.updateOne(
        { _id: req.buyer._id },
        { $pull: { cart: { artwork: { $in: missingIds } } } }
      );
    }

    const priced = lines.filter((line) => line.available);
    const plain = computeAmounts({ lines: priced, pricingLocked: priced.length > 0 });
    const { coupon, discountUsd, error: couponError } = await applyCoupon(req.query.coupon, plain.subtotalUsd, {
      buyerId: req.buyer._id,
    });
    const amounts = coupon
      ? computeAmounts({ lines: priced, discountUsd, pricingLocked: priced.length > 0 })
      : plain;

    res.status(200).json({
      success: true,
      data: {
        items: lines,
        count: lines.length,
        availableCount: priced.length,
        amounts,
        checkoutReady: priced.length > 0,
        coupon,
        couponError,
      },
    });
  } catch (error) {
    console.error('Error fetching cart:', error);
    res.status(500).json({ success: false, message: 'Failed to load cart' });
  }
};

/**
 * @route POST /api/buyer/cart
 */
exports.addToCart = async (req, res) => {
  try {
    const { artworkId } = req.body;
    if (!artworkId) {
      return res.status(400).json({ success: false, message: 'artworkId is required' });
    }

    const artwork = await Artwork.findById(artworkId).select('status title storefront.published');
    if (!artwork) {
      return res.status(404).json({ success: false, message: 'Artwork not found' });
    }
    if (!isBuyable(artwork)) {
      const message =
        artwork.status === 'reserved'
          ? 'This piece is on hold while another buyer completes checkout'
          : artwork.status === 'sold'
            ? 'This artwork has already been sold'
            : 'This artwork is not on sale yet';
      return res.status(409).json({ success: false, message, status: artwork.status });
    }

    const buyer = await Buyer.findById(req.buyer._id).select('cart');
    if (buyer.cart.length >= CART_LIMIT) {
      return res.status(400).json({
        success: false,
        message: `A cart can hold at most ${CART_LIMIT} artworks`,
      });
    }

    const alreadyInCart = buyer.cart.some((line) => String(line.artwork) === String(artworkId));
    if (alreadyInCart) {
      // Artwork is one-of-a-kind stock, so a second add is a no-op rather than a
      // quantity increase; reporting success keeps the button honest.
      return res.status(200).json({
        success: true,
        message: 'Already in your cart',
        data: { items: buyer.cart.map((line) => String(line.artwork)), count: buyer.cart.length },
      });
    }

    await Buyer.updateOne(
      { _id: req.buyer._id },
      { $push: { cart: { artwork: artworkId, addedAt: new Date() } } }
    );

    const updated = await Buyer.findById(req.buyer._id).select('cart');
    res.status(200).json({
      success: true,
      message: 'Added to cart',
      data: {
        items: updated.cart.map((line) => String(line.artwork)),
        count: updated.cart.length,
      },
    });
  } catch (error) {
    console.error('Error adding to cart:', error);
    res.status(500).json({ success: false, message: 'Failed to update cart' });
  }
};

/**
 * @route DELETE /api/buyer/cart/:artworkId
 */
exports.removeFromCart = async (req, res) => {
  try {
    await Buyer.updateOne(
      { _id: req.buyer._id },
      { $pull: { cart: { artwork: req.params.artworkId } } }
    );
    const buyer = await Buyer.findById(req.buyer._id).select('cart');
    res.status(200).json({
      success: true,
      data: { items: buyer.cart.map((line) => String(line.artwork)), count: buyer.cart.length },
    });
  } catch (error) {
    console.error('Error removing from cart:', error);
    res.status(500).json({ success: false, message: 'Failed to update cart' });
  }
};

/**
 * @route DELETE /api/buyer/cart
 */
exports.clearCart = async (req, res) => {
  try {
    await Buyer.updateOne({ _id: req.buyer._id }, { $set: { cart: [] } });
    res.status(200).json({ success: true, data: { items: [], count: 0 } });
  } catch (error) {
    console.error('Error clearing cart:', error);
    res.status(500).json({ success: false, message: 'Failed to clear cart' });
  }
};

/**
 * @route GET /api/buyer/coupons
 * @access Public — the storefront's offer panel lists what a buyer can apply.
 */
exports.listCoupons = async (req, res) => {
  try {
    res.status(200).json({ success: true, data: await listPublicCoupons() });
  } catch (error) {
    console.error('Error listing coupons:', error);
    res.status(500).json({ success: false, message: 'Failed to load offers' });
  }
};
