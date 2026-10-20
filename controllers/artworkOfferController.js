const Artwork = require('../models/Artwork');
const { buyerPriceInr, isBuyable } = require('../utils/buyerProjection');
const { getRate, inrToUsd } = require('../utils/currency');
const ArtworkOffer = require('../models/ArtworkOffer');
const Buyer = require('../models/Buyer');
const BuyerNotification = require('../models/BuyerNotification');
const { sendMail, escapeHtml } = require('../utils/mailer');
const { claimArtwork, expireOpenOffers, sweepStaleCommerceState } = require('../utils/reservation');

const NEGOTIATION_WINDOW_HOURS = Number(process.env.OFFER_NEGOTIATION_HOURS) || 48;
const PURCHASE_WINDOW_HOURS = Number(process.env.OFFER_PAYMENT_WINDOW_HOURS) || 24;

function hoursFromNow(hours) {
  return new Date(Date.now() + hours * 60 * 60 * 1000);
}

function serializeOffer(offer, artwork) {
  return {
    id: String(offer._id),
    // The admin queue populates artworkId, so this has to read the id out of the
    // document rather than String() it, which would dump the whole subdocument.
    artworkId: offer.artworkId && offer.artworkId._id ? String(offer.artworkId._id) : String(offer.artworkId),
    artwork: artwork
      ? {
          id: String(artwork._id),
          title: artwork.title,
          artistName: artwork.artistName,
          imageUrl: artwork.imageUrl,
          status: artwork.status,
        }
      : null,
    askingPriceUsd: offer.askingPriceUsd,
    amountUsd: offer.amountUsd,
    counterAmountUsd: offer.counterAmountUsd,
    acceptedPriceUsd: offer.acceptedPriceUsd,
    message: offer.message,
    adminNote: offer.adminNote,
    status: offer.status,
    expiresAt: offer.expiresAt,
    acceptedExpiresAt: offer.acceptedExpiresAt,
    orderId: offer.orderId ? String(offer.orderId) : null,
    history: offer.history,
    createdAt: offer.createdAt,
    // Drives the countdown and the buttons the buyer is allowed to press now.
    canWithdraw: ArtworkOffer.OPEN_STATUSES.includes(offer.status),
    canAcceptCounter: offer.status === 'countered',
    canPurchase: offer.status === 'accepted' && (!offer.acceptedExpiresAt || offer.acceptedExpiresAt > new Date()),
  };
}

/**
 * @desc    Propose a price on an artwork
 * @route   POST /api/buyer/offers
 * @access  Private (buyer)
 */
exports.createOffer = async (req, res) => {
  try {
    await sweepStaleCommerceState();

    const { artworkId, message } = req.body;
    const amountUsd = Number(req.body.amountUsd);

    if (!artworkId) return res.status(400).json({ success: false, message: 'artworkId is required' });
    if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
      return res.status(400).json({ success: false, message: 'Offer amount must be a positive number' });
    }
    if (String(message || '').length > 500) {
      return res.status(400).json({ success: false, message: 'Your message must be 500 characters or fewer' });
    }

    const artwork = await Artwork.findById(artworkId).select('title artistName price status imageUrl storefront');
    const askingUsd = artwork ? inrToUsd(buyerPriceInr(artwork), await getRate()) : 0;
    if (!artwork) {
      return res.status(404).json({ success: false, message: 'Artwork not found' });
    }
    if (!isBuyable(artwork)) {
      return res.status(409).json({
        success: false,
        message:
          artwork.status === 'sold'
            ? 'This artwork has already been sold'
            : artwork.status === 'reserved'
              ? 'This artwork is on hold and cannot receive new offers'
              : 'This artwork is not open for offers yet',
      });
    }
    if (amountUsd >= askingUsd) {
      return res.status(400).json({
        success: false,
        message: `An offer must be below the asking price of $${askingUsd.toLocaleString('en-US')}. Add it to your cart to buy at that price.`,
      });
    }

    const existing = await ArtworkOffer.findOne({
      artworkId: artwork._id,
      buyerId: req.buyer._id,
      status: { $in: ArtworkOffer.OPEN_STATUSES },
    });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'You already have an open offer on this artwork',
        data: { offerId: String(existing._id), status: existing.status },
      });
    }

    const offer = await ArtworkOffer.create({
      artworkId: artwork._id,
      buyerId: req.buyer._id,
      askingPriceUsd: askingUsd,
      amountUsd,
      message: String(message || '').trim(),
      status: 'pending',
      expiresAt: hoursFromNow(NEGOTIATION_WINDOW_HOURS),
      history: [
        { from: 'buyer', status: 'pending', amountUsd, message: 'Offer submitted' },
      ],
    });

    await BuyerNotification.notify(req.buyer._id, {
      kind: 'offer',
      title: `Offer submitted for "${artwork.title}"`,
      body: `We will review your offer of $${amountUsd.toLocaleString('en-US')} within ${NEGOTIATION_WINDOW_HOURS} hours.`,
      link: `/profile/offers`,
    });

    res.status(201).json({ success: true, message: 'Offer submitted', data: serializeOffer(offer, artwork) });
  } catch (error) {
    console.error('Error creating offer:', error);
    res.status(500).json({ success: false, message: 'Failed to submit offer' });
  }
};

/**
 * @route GET /api/buyer/offers
 */
exports.listMyOffers = async (req, res) => {
  try {
    await expireOpenOffers(new Date());

    const filter = { buyerId: req.buyer._id };
    if (req.query.status && ArtworkOffer.OFFER_STATUSES.includes(req.query.status)) {
      filter.status = req.query.status;
    }

    const offers = await ArtworkOffer.find(filter).sort({ createdAt: -1 }).limit(100);
    const artworks = await Artwork.find({ _id: { $in: offers.map((o) => o.artworkId) } })
      .select('title artistName imageUrl status');
    const byId = new Map(artworks.map((a) => [String(a._id), a]));

    res.status(200).json({
      success: true,
      data: offers.map((offer) => serializeOffer(offer, byId.get(String(offer.artworkId)))),
      count: offers.length,
    });
  } catch (error) {
    console.error('Error listing offers:', error);
    res.status(500).json({ success: false, message: 'Failed to load your offers' });
  }
};

/**
 * @route GET /api/buyer/offers/:id
 */
exports.getMyOffer = async (req, res) => {
  try {
    const offer = await ArtworkOffer.findOne({ _id: req.params.id, buyerId: req.buyer._id });
    if (!offer) return res.status(404).json({ success: false, message: 'Offer not found' });

    const artwork = await Artwork.findById(offer.artworkId).select('title artistName imageUrl status');
    res.status(200).json({ success: true, data: serializeOffer(offer, artwork) });
  } catch (error) {
    console.error('Error loading offer:', error);
    res.status(500).json({ success: false, message: 'Failed to load offer' });
  }
};

/**
 * @route POST /api/buyer/offers/:id/withdraw
 */
exports.withdrawOffer = async (req, res) => {
  try {
    const offer = await ArtworkOffer.findOne({ _id: req.params.id, buyerId: req.buyer._id });
    if (!offer) return res.status(404).json({ success: false, message: 'Offer not found' });

    if (!ArtworkOffer.OPEN_STATUSES.includes(offer.status)) {
      return res.status(409).json({
        success: false,
        message: `An offer that is already ${offer.status} cannot be withdrawn`,
      });
    }

    offer.status = 'withdrawn';
    offer.history.push({ from: 'buyer', status: 'withdrawn', amountUsd: offer.amountUsd, message: 'Withdrawn by buyer' });
    await offer.save();

    const artwork = await Artwork.findById(offer.artworkId).select('title');
    res.status(200).json({ success: true, message: 'Offer withdrawn', data: serializeOffer(offer, artwork) });
  } catch (error) {
    console.error('Error withdrawing offer:', error);
    res.status(500).json({ success: false, message: 'Failed to withdraw offer' });
  }
};

/**
 * @desc    Buyer accepts the admin's counter-offer, which reserves the artwork to
 *          them for a fixed payment window and lets checkout price it at the
 *          negotiated figure.
 * @route   POST /api/buyer/offers/:id/accept
 * @access  Private (buyer)
 */
exports.acceptCounter = async (req, res) => {
  try {
    const offer = await ArtworkOffer.findOne({ _id: req.params.id, buyerId: req.buyer._id });
    if (!offer) return res.status(404).json({ success: false, message: 'Offer not found' });

    if (offer.status !== 'countered') {
      return res.status(409).json({
        success: false,
        message: `There is no counter-offer to accept on this ${offer.status} offer`,
      });
    }
    if (offer.expiresAt && offer.expiresAt < new Date()) {
      offer.status = 'expired';
      offer.history.push({ from: 'system', status: 'expired', message: 'Counter-offer window closed' });
      await offer.save();
      return res.status(410).json({ success: false, message: 'This counter-offer has expired' });
    }

    const priceUsd = Number(offer.counterAmountUsd);
    if (!Number.isFinite(priceUsd) || priceUsd <= 0) {
      return res.status(409).json({ success: false, message: 'This counter-offer has no valid amount' });
    }

    const acceptedExpiresAt = hoursFromNow(PURCHASE_WINDOW_HOURS);
    const claim = await claimArtwork(offer.artworkId, offer.buyerId, acceptedExpiresAt);
    if (!claim.ok) {
      offer.status = 'expired';
      offer.history.push({ from: 'system', status: 'expired', message: 'Artwork is no longer available' });
      await offer.save();
      return res.status(409).json({
        success: false,
        message: 'This artwork is no longer available to purchase at the agreed price',
      });
    }

    offer.status = 'accepted';
    offer.acceptedPriceUsd = priceUsd;
    offer.acceptedExpiresAt = acceptedExpiresAt;
    offer.history.push({
      from: 'buyer',
      status: 'accepted',
      amountUsd: priceUsd,
      message: 'Counter-offer accepted by buyer',
    });
    await offer.save();

    await BuyerNotification.notify(offer.buyerId, {
      kind: 'offer',
      title: `Price agreed on "${claim.artwork.title}"`,
      body: `Complete payment of $${priceUsd.toLocaleString('en-US')} within ${PURCHASE_WINDOW_HOURS} hours to secure it.`,
      link: `/checkout?offer=${offer._id}`,
    });

    const artwork = claim.artwork;
    res.status(200).json({
      success: true,
      message: 'Counter-offer accepted. Complete your purchase to secure the artwork.',
      data: serializeOffer(offer, artwork),
    });
  } catch (error) {
    console.error('Error accepting counter-offer:', error);
    res.status(500).json({ success: false, message: 'Failed to accept counter-offer' });
  }
};

// ---------------------------------------------------------------------------
// Admin side
// ---------------------------------------------------------------------------

async function loadOfferForAdmin(offerId) {
  const offer = await ArtworkOffer.findById(offerId);
  if (!offer) return { error: 'Offer not found', status: 404 };
  return { offer };
}

/**
 * @route GET /api/admin/buyer/offers
 */
exports.listAllOffers = async (req, res) => {
  try {
    await expireOpenOffers(new Date());

    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
    const page = Math.max(Number(req.query.page) || 1, 1);
    const filter = {};
    if (req.query.status && ArtworkOffer.OFFER_STATUSES.includes(req.query.status)) {
      filter.status = req.query.status;
    }

    const [total, offers] = await Promise.all([
      ArtworkOffer.countDocuments(filter),
      ArtworkOffer.find(filter)
        .sort({ status: 1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('artworkId', 'title artistName imageUrl price status')
        .populate('buyerId', 'name email phone'),
    ]);

    res.status(200).json({
      success: true,
      data: offers.map((offer) => ({
        ...serializeOffer(offer, offer.artworkId),
        buyer: offer.buyerId
          ? { id: String(offer.buyerId._id), name: offer.buyerId.name, email: offer.buyerId.email, phone: offer.buyerId.phone }
          : null,
        askingPriceUsd: offer.askingPriceUsd,
      })),
      pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    });
  } catch (error) {
    console.error('Error listing all offers:', error);
    res.status(500).json({ success: false, message: 'Failed to load offers' });
  }
};

/**
 * @route POST /api/admin/buyer/offers/:id/counter
 */
exports.adminCounter = async (req, res) => {
  try {
    const { offer, error, status } = await loadOfferForAdmin(req.params.id);
    if (error) return res.status(status).json({ success: false, message: error });

    if (!ArtworkOffer.OPEN_STATUSES.includes(offer.status)) {
      return res.status(409).json({ success: false, message: `This offer is already ${offer.status}` });
    }

    const counterAmountUsd = Number(req.body.counterAmountUsd);
    const artwork = await Artwork.findById(offer.artworkId).select('title price status artistName storefront');
    if (!isBuyable(artwork)) {
      return res.status(409).json({ success: false, message: 'The artwork is no longer on sale' });
    }
    if (!Number.isFinite(counterAmountUsd) || counterAmountUsd <= 0) {
      return res.status(400).json({ success: false, message: 'counterAmountUsd must be a positive number' });
    }
    if (counterAmountUsd > inrToUsd(buyerPriceInr(artwork), await getRate())) {
      return res.status(400).json({ success: false, message: 'A counter-offer cannot exceed the asking price' });
    }
    if (counterAmountUsd <= offer.amountUsd) {
      return res.status(400).json({
        success: false,
        message: 'A counter-offer must be above the buyer offer, otherwise accept it instead',
      });
    }

    offer.status = 'countered';
    offer.counterAmountUsd = counterAmountUsd;
    offer.adminNote = String(req.body.note || '').slice(0, 500);
    offer.handledBy = req.admin?._id || null;
    offer.handledAt = new Date();
    offer.expiresAt = hoursFromNow(NEGOTIATION_WINDOW_HOURS);
    offer.history.push({
      from: 'admin',
      status: 'countered',
      amountUsd: counterAmountUsd,
      message: offer.adminNote || 'Counter-offer proposed',
    });
    await offer.save();

    const buyer = await Buyer.findById(offer.buyerId).select('name email');
    await BuyerNotification.notify(offer.buyerId, {
      kind: 'offer',
      title: `Counter-offer on "${artwork.title}"`,
      body: `We can offer it at $${counterAmountUsd.toLocaleString('en-US')}. Accept within ${NEGOTIATION_WINDOW_HOURS} hours.`,
      link: '/profile/offers',
    });
    await sendMail({
      to: buyer?.email,
      subject: `Kalivo — counter-offer on "${artwork.title}"`,
      title: 'We have a counter-offer for you',
      html:
        `<p>Dear ${escapeHtml(buyer?.name || 'Customer')},</p>` +
        `<p>Thank you for your interest in <strong>${escapeHtml(artwork.title)}</strong> by ${escapeHtml(artwork.artistName || 'the artist')}.</p>` +
        `<p>We are able to release this work at <strong>$${counterAmountUsd.toLocaleString('en-US')}</strong>.</p>` +
        `${offer.adminNote ? `<p>${escapeHtml(offer.adminNote)}</p>` : ''}` +
        `<p>Please accept or withdraw within ${NEGOTIATION_WINDOW_HOURS} hours.</p>`,
    });

    res.status(200).json({ success: true, message: 'Counter-offer sent', data: serializeOffer(offer, artwork) });
  } catch (error) {
    console.error('Error sending counter-offer:', error);
    res.status(500).json({ success: false, message: 'Failed to send counter-offer' });
  }
};

/**
 * @route POST /api/admin/buyer/offers/:id/accept
 */
exports.adminAccept = async (req, res) => {
  try {
    const { offer, error, status } = await loadOfferForAdmin(req.params.id);
    if (error) return res.status(status).json({ success: false, message: error });

    if (!ArtworkOffer.OPEN_STATUSES.includes(offer.status)) {
      return res.status(409).json({ success: false, message: `This offer is already ${offer.status}` });
    }

    const priceUsd = offer.status === 'countered' ? offer.counterAmountUsd : offer.amountUsd;
    const acceptedExpiresAt = hoursFromNow(PURCHASE_WINDOW_HOURS);

    const claim = await claimArtwork(offer.artworkId, offer.buyerId, acceptedExpiresAt);
    if (!claim.ok) {
      return res.status(409).json({
        success: false,
        message: 'This artwork is no longer on sale, so the offer cannot be accepted',
      });
    }

    offer.status = 'accepted';
    offer.acceptedPriceUsd = Number(priceUsd);
    offer.acceptedExpiresAt = acceptedExpiresAt;
    offer.adminNote = String(req.body.note || '').slice(0, 500);
    offer.handledBy = req.admin?._id || null;
    offer.handledAt = new Date();
    offer.history.push({
      from: 'admin',
      status: 'accepted',
      amountUsd: Number(priceUsd),
      message: offer.adminNote || 'Offer accepted',
    });
    await offer.save();

    const artwork = claim.artwork;
    const buyer = await Buyer.findById(offer.buyerId).select('name email');
    await BuyerNotification.notify(offer.buyerId, {
      kind: 'offer',
      title: `Your offer on "${artwork.title}" was accepted`,
      body: `Complete payment of $${Number(priceUsd).toLocaleString('en-US')} within ${PURCHASE_WINDOW_HOURS} hours.`,
      link: `/checkout?offer=${offer._id}`,
    });
    await sendMail({
      to: buyer?.email,
      subject: `Kalivo — your offer on "${artwork.title}" is accepted`,
      title: 'Your offer has been accepted',
      html:
        `<p>Dear ${escapeHtml(buyer?.name || 'Customer')},</p>` +
        `<p>We are pleased to accept your offer of <strong>$${Number(priceUsd).toLocaleString('en-US')}</strong> ` +
        `on <strong>${escapeHtml(artwork.title)}</strong>.</p>` +
        `<p>The work is held for you for <strong>${PURCHASE_WINDOW_HOURS} hours</strong>. ` +
        'Complete payment from your Kalivo account to secure it.</p>' +
        `${offer.adminNote ? `<p>${escapeHtml(offer.adminNote)}</p>` : ''}`,
    });

    res.status(200).json({ success: true, message: 'Offer accepted', data: serializeOffer(offer, artwork) });
  } catch (error) {
    console.error('Error accepting offer:', error);
    res.status(500).json({ success: false, message: 'Failed to accept offer' });
  }
};

/**
 * @route POST /api/admin/buyer/offers/:id/reject
 */
exports.adminReject = async (req, res) => {
  try {
    const { offer, error, status } = await loadOfferForAdmin(req.params.id);
    if (error) return res.status(status).json({ success: false, message: error });

    if (!ArtworkOffer.OPEN_STATUSES.includes(offer.status)) {
      return res.status(409).json({ success: false, message: `This offer is already ${offer.status}` });
    }

    const reason = String(req.body.note || '').slice(0, 500);
    if (!reason) {
      return res.status(400).json({ success: false, message: 'A note explaining the rejection is required' });
    }

    offer.status = 'rejected';
    offer.adminNote = reason;
    offer.handledBy = req.admin?._id || null;
    offer.handledAt = new Date();
    offer.history.push({ from: 'admin', status: 'rejected', amountUsd: offer.amountUsd, message: reason });
    await offer.save();

    const artwork = await Artwork.findById(offer.artworkId).select('title artistName');
    const buyer = await Buyer.findById(offer.buyerId).select('name email');
    await BuyerNotification.notify(offer.buyerId, {
      kind: 'offer',
      title: `Offer on "${artwork?.title || 'artwork'}" was not accepted`,
      body: reason,
      link: '/profile/offers',
    });
    await sendMail({
      to: buyer?.email,
      subject: `Kalivo — update on your offer for "${artwork?.title || 'artwork'}"`,
      title: 'About your offer',
      html:
        `<p>Dear ${escapeHtml(buyer?.name || 'Customer')},</p>` +
        `<p>Unfortunately we are unable to release <strong>${escapeHtml(artwork?.title || 'this work')}</strong> at $${Number(offer.amountUsd).toLocaleString('en-US')}.</p>` +
        `<p>${escapeHtml(reason)}</p>`,
    });

    res.status(200).json({ success: true, message: 'Offer rejected', data: serializeOffer(offer, artwork) });
  } catch (error) {
    console.error('Error rejecting offer:', error);
    res.status(500).json({ success: false, message: 'Failed to reject offer' });
  }
};
