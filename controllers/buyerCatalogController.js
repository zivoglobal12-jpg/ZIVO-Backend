const Artwork = require('../models/Artwork');
const { getRate, inrToUsd, usdToInr, toBuyerArtwork } = require('../utils/currency');
const ArtworkView = require('../models/ArtworkView');
const ArtworkOffer = require('../models/ArtworkOffer');
const { sweepStaleCommerceState } = require('../utils/reservation');
const { BUYER_PROJECTION, BUYER_VISIBLE, BUYER_PRICE_FIELD, PUBLISHED } = require('../utils/buyerProjection');

const SORTS = {
  recent: { createdAt: -1 },
  price_asc: { [BUYER_PRICE_FIELD]: 1, createdAt: -1 },
  price_desc: { [BUYER_PRICE_FIELD]: -1, createdAt: -1 },
  artist: { artistName: 1, createdAt: -1 },
};

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildFilter(query, rate) {
  const filter = { ...BUYER_VISIBLE };

  const search = (query.search || query.q || '').trim();
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [
      { title: pattern },
      { artistName: pattern },
      { category: pattern },
      { medium: pattern },
      { description: pattern },
    ];
  }

  const category = (query.category || '').trim();
  if (category && category.toUpperCase() !== 'ALL') filter.category = new RegExp(`^${escapeRegex(category)}$`, 'i');

  const medium = (query.medium || '').trim();
  if (medium && medium.toUpperCase() !== 'ALL') filter.medium = new RegExp(`^${escapeRegex(medium)}$`, 'i');

  const artist = (query.artist || '').trim();
  if (artist) filter.artistName = new RegExp(`^${escapeRegex(artist)}$`, 'i');

  const since = (query.since || '').trim();
  if (since) {
    const sinceDate = new Date(since);
    if (!Number.isNaN(sinceDate.getTime())) filter.createdAt = { $gte: sinceDate };
  }

  const year = (query.year || '').trim();
  if (year && year.toUpperCase() !== 'ALL') filter.year = new RegExp(`^${escapeRegex(year)}$`, 'i');

  const minPrice = Number(query.minPrice);
  const maxPrice = Number(query.maxPrice);
  if (Number.isFinite(minPrice) && query.minPrice !== undefined && query.minPrice !== '') {
    filter[BUYER_PRICE_FIELD] = { ...filter[BUYER_PRICE_FIELD], $gte: usdToInr(minPrice, rate) };
  }
  if (Number.isFinite(maxPrice) && query.maxPrice !== undefined && query.maxPrice !== '') {
    filter[BUYER_PRICE_FIELD] = { ...filter[BUYER_PRICE_FIELD], $lte: usdToInr(maxPrice, rate) };
  }

  return filter;
}

function readPaging(query) {
  const limitRaw = Number(query.limit);
  const pageRaw = Number(query.page);
  const limit = Math.min(Math.max(Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 12, 1), 48);
  const page = Math.max(Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1, 1);
  return { limit, page, skip: (page - 1) * limit };
}

/**
 * @desc    Searchable, filterable, paginated storefront catalog
 * @route   GET /api/buyer/artworks
 * @access  Public
 */
exports.listArtworks = async (req, res) => {
  try {
    await sweepStaleCommerceState();
    const rate = await getRate();
    const filter = buildFilter(req.query, rate);
    const { limit, page, skip } = readPaging(req.query);
    const sort = SORTS[req.query.sort] || SORTS.recent;

    const [total, docs] = await Promise.all([
      Artwork.countDocuments(filter),
      Artwork.find(filter)
        .select(BUYER_PROJECTION)
        .populate('sellerId', 'name avatar city state')
        .sort(sort)
        .skip(skip)
        .limit(limit),
    ]);

    const savedIds = req.buyer ? req.buyer.savedArtworks : [];
    const cartIds = req.buyer ? req.buyer.cart.map((line) => line.artwork) : [];

    const items = docs.map((doc) => {
      const item = toBuyerArtwork(doc.toObject(), rate);
      item.isAvailable = item.status === 'active';
      item.isSaved = savedIds.some((id) => id.equals(doc._id));
      item.isInCart = cartIds.some((id) => id.equals(doc._id));
      return item;
    });

    res.status(200).json({
      success: true,
      data: items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(Math.ceil(total / limit), 1),
        hasMore: page * limit < total,
      },
    });
  } catch (error) {
    console.error('Error fetching buyer artworks:', error);
    res.status(500).json({ success: false, message: 'Failed to load artworks' });
  }
};

/**
 * @desc    Single artwork for the product page
 * @route   GET /api/buyer/artworks/:id
 * @access  Public (personalised when signed in)
 */
exports.getArtwork = async (req, res) => {
  try {
    await sweepStaleCommerceState();

    const artwork = await Artwork.findOne({ _id: req.params.id, ...BUYER_VISIBLE })
      .select(`${BUYER_PROJECTION} _id reservedForBuyerId reservedUntil`)
      .populate('sellerId', 'name avatar city state');

    if (!artwork) {
      return res.status(404).json({ success: false, message: 'Artwork not found' });
    }

    // Feeds the seller's view analytics; never holds up the page.
    ArtworkView.record(artwork._id, artwork.sellerId?._id || artwork.sellerId).catch(() => {});

    const payload = toBuyerArtwork(artwork.toObject(), await getRate());
    payload.isAvailable = payload.status === 'active';

    // Whose hold is this: the buyer ids stay on the server, only the answer ships.
    const heldByMe =
      Boolean(payload.reservedForBuyerId) &&
      String(payload.reservedForBuyerId) === String(req.buyer?._id || '');
    delete payload.reservedForBuyerId;
    delete payload.reservedUntil;
    payload.heldByMe = heldByMe;

    if (req.buyer) {
      payload.isSaved = req.buyer.savedArtworks.some((id) => id.equals(artwork._id));
      payload.isInCart = req.buyer.cart.some((line) => line.artwork.equals(artwork._id));

      const openOffer = await ArtworkOffer.findOne({
        artworkId: artwork._id,
        buyerId: req.buyer._id,
        $or: [
          { status: { $in: ArtworkOffer.OPEN_STATUSES } },
          // An agreed price stays the buyer's business until they order it or the
          // hold on it lapses.
          { status: 'accepted', orderId: null, acceptedExpiresAt: { $gt: new Date() } },
        ],
      })
        .sort({ createdAt: -1 })
        .select('status amountUsd counterAmountUsd acceptedPriceUsd expiresAt acceptedExpiresAt createdAt');

      if (openOffer) {
        const summary = openOffer.toObject();
        delete summary._id;
        payload.openOffer = { id: String(openOffer._id), ...summary };
      } else {
        payload.openOffer = null;
      }
    } else {
      payload.isSaved = false;
      payload.isInCart = false;
      payload.openOffer = null;
    }

    res.status(200).json({ success: true, data: payload });
  } catch (error) {
    console.error('Error fetching buyer artwork:', error);
    res.status(500).json({ success: false, message: 'Failed to load artwork' });
  }
};

/**
 * @desc    Distinct artists with their published work counts, for /artists
 * @route   GET /api/buyer/artists
 * @access  Public
 */
exports.listArtists = async (req, res) => {
  try {
    const artists = await Artwork.aggregate([
      { $match: BUYER_VISIBLE },
      {
        $group: {
          _id: '$artistName',
          artistName: { $first: '$artistName' },
          artworkCount: { $sum: 1 },
          featuredImage: { $first: '$imageUrl' },
          categories: { $addToSet: '$category' },
          lowestPrice: { $min: '$storefront.priceInr' },
          latestAt: { $max: '$createdAt' },
        },
      },
      { $sort: { artworkCount: -1, artistName: 1 } },
    ]);

    const rate = await getRate();
    res.status(200).json({
      success: true,
      data: artists.map((a) => ({ ...a, lowestPrice: inrToUsd(a.lowestPrice, rate) })),
    });
  } catch (error) {
    console.error('Error fetching artists:', error);
    res.status(500).json({ success: false, message: 'Failed to load artists' });
  }
};

/**
 * @desc    Distinct filter facets so the storefront can build its filter bar from
 *          real data instead of a hardcoded list
 * @route   GET /api/buyer/facets
 * @access  Public
 */
exports.listFacets = async (req, res) => {
  try {
    const match = { status: { $in: ['active', 'reserved'] }, ...PUBLISHED };
    const [categories, mediums, years, priceRange] = await Promise.all([
      Artwork.aggregate([
        { $match: match },
        { $group: { _id: '$category', count: { $sum: 1 }, imageUrl: { $first: '$imageUrl' } } },
        { $sort: { count: -1 } },
      ]),
      Artwork.aggregate([{ $match: match }, { $group: { _id: '$medium', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
      Artwork.aggregate([{ $match: match }, { $group: { _id: '$year', count: { $sum: 1 } } }, { $sort: { _id: -1 } }]),
      Artwork.aggregate([{ $match: match }, { $group: { _id: null, min: { $min: '$storefront.priceInr' }, max: { $max: '$storefront.priceInr' } } }]),
    ]);

    const rate = await getRate();
    const shape = (rows) => rows.filter((r) => r._id).map((r) => ({ value: r._id, count: r.count }));
    const shapeCategories = (rows) =>
      rows.filter((r) => r._id).map((r) => ({ value: r._id, count: r.count, imageUrl: r.imageUrl || '' }));

    res.status(200).json({
      success: true,
      data: {
        categories: shapeCategories(categories),
        mediums: shape(mediums),
        years: shape(years),
        priceRange: priceRange[0]
          ? { min: inrToUsd(priceRange[0].min, rate), max: inrToUsd(priceRange[0].max, rate) }
          : { min: 0, max: 0 },
      },
    });
  } catch (error) {
    console.error('Error fetching facets:', error);
    res.status(500).json({ success: false, message: 'Failed to load filters' });
  }
};
