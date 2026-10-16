const Exhibition = require('../models/Exhibition');
const Payout = require('../models/Payout');
const Artwork = require('../models/Artwork');
const Seller = require('../models/Seller');
const { storeImage } = require('../utils/cloudinary');

/**
 * Admin side of the seller programme: exhibitions and payout requests.
 * Mounted under /api/admin/seller-ops behind protect + requireSuperadmin.
 */

function adminName(req) {
  return req.admin?.email || 'admin';
}

function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

// -------------------------------------------------------------- exhibitions ---

async function exhibitionPayload(body) {
  const startsAt = parseDate(body.startsAt);
  const endsAt = parseDate(body.endsAt);
  const submissionDeadline = parseDate(body.submissionDeadline);
  if (!String(body.title || '').trim()) return { error: 'A title is required' };
  if (!startsAt || !endsAt) return { error: 'Start and end dates are required' };
  if (endsAt <= startsAt) return { error: 'The exhibition must end after it starts' };
  if (submissionDeadline === undefined) return { error: 'The submission deadline is not a valid date' };
  if (submissionDeadline && submissionDeadline > endsAt) return { error: 'Submissions must close before the exhibition ends' };

  return {
    value: {
      title: String(body.title).trim().slice(0, 140),
      theme: String(body.theme || '').trim().slice(0, 80),
      description: String(body.description || '').trim().slice(0, 3000),
      venue: String(body.venue || 'Online showroom').trim().slice(0, 120),
      curatorName: String(body.curatorName || '').trim().slice(0, 80),
      coverImageUrl: await storeImage(body.coverImageUrl, 'exhibitions'),
      startsAt,
      endsAt,
      submissionDeadline,
      minPrice: Math.max(Number(body.minPrice) || 0, 0),
      maxEntriesPerSeller: Math.min(Math.max(Number(body.maxEntriesPerSeller) || 5, 1), 50),
      isPublished: Boolean(body.isPublished),
    },
  };
}

function serializeExhibition(x) {
  const counts = x.entries.reduce((acc, e) => ({ ...acc, [e.status]: (acc[e.status] || 0) + 1 }), {});
  return {
    id: String(x._id),
    title: x.title,
    theme: x.theme,
    description: x.description,
    venue: x.venue,
    curatorName: x.curatorName,
    coverImageUrl: x.coverImageUrl,
    startsAt: x.startsAt,
    endsAt: x.endsAt,
    submissionDeadline: x.submissionDeadline,
    minPrice: x.minPrice,
    maxEntriesPerSeller: x.maxEntriesPerSeller,
    isPublished: x.isPublished,
    phase: x.phase(),
    acceptsEntries: x.acceptsEntries(),
    entryCounts: { pending: counts.pending || 0, accepted: counts.accepted || 0, rejected: counts.rejected || 0 },
    createdAt: x.createdAt,
  };
}

exports.listExhibitions = async (req, res) => {
  try {
    const rows = await Exhibition.find().sort({ startsAt: -1 });
    res.json({ success: true, data: rows.map(serializeExhibition) });
  } catch (error) {
    console.error('Error listing exhibitions:', error);
    res.status(500).json({ success: false, message: 'Failed to load exhibitions' });
  }
};

exports.createExhibition = async (req, res) => {
  try {
    const { value, error } = await exhibitionPayload(req.body);
    if (error) return res.status(400).json({ success: false, message: error });
    const x = await Exhibition.create({ ...value, createdBy: adminName(req) });
    res.status(201).json({ success: true, message: 'Exhibition created', data: serializeExhibition(x) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('Error creating exhibition:', error);
    res.status(500).json({ success: false, message: 'Failed to create the exhibition' });
  }
};

exports.updateExhibition = async (req, res) => {
  try {
    const x = await Exhibition.findById(req.params.id);
    if (!x) return res.status(404).json({ success: false, message: 'Exhibition not found' });
    const { value, error } = await exhibitionPayload({ ...serializeExhibition(x), ...req.body });
    if (error) return res.status(400).json({ success: false, message: error });
    Object.assign(x, value);
    await x.save();
    res.json({ success: true, message: 'Exhibition updated', data: serializeExhibition(x) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('Error updating exhibition:', error);
    res.status(500).json({ success: false, message: 'Failed to update the exhibition' });
  }
};

exports.deleteExhibition = async (req, res) => {
  try {
    const x = await Exhibition.findById(req.params.id);
    if (!x) return res.status(404).json({ success: false, message: 'Exhibition not found' });
    if (x.entries.some((e) => e.status === 'accepted') && x.phase() !== 'upcoming') {
      return res.status(409).json({ success: false, message: 'This exhibition has run with accepted works. Unpublish it instead.' });
    }
    await x.deleteOne();
    res.json({ success: true, message: 'Exhibition deleted' });
  } catch (error) {
    console.error('Error deleting exhibition:', error);
    res.status(500).json({ success: false, message: 'Failed to delete the exhibition' });
  }
};

exports.listEntries = async (req, res) => {
  try {
    const x = await Exhibition.findById(req.params.id);
    if (!x) return res.status(404).json({ success: false, message: 'Exhibition not found' });
    const live = x.entries.filter((e) => e.status !== 'withdrawn');
    const [artworks, sellers] = await Promise.all([
      Artwork.find({ _id: { $in: live.map((e) => e.artworkId) } }).select('title artistName imageUrl price status category').lean(),
      Seller.find({ _id: { $in: live.map((e) => e.sellerId) } }).select('name email city state').lean(),
    ]);
    const art = new Map(artworks.map((a) => [String(a._id), a]));
    const sel = new Map(sellers.map((s) => [String(s._id), s]));
    res.json({
      success: true,
      data: live.map((e) => ({
        id: String(e._id),
        status: e.status,
        note: e.note,
        submittedAt: e.submittedAt,
        decidedAt: e.decidedAt,
        artwork: art.get(String(e.artworkId)) ? { id: String(e.artworkId), ...art.get(String(e.artworkId)) } : null,
        seller: sel.get(String(e.sellerId)) ? { id: String(e.sellerId), ...sel.get(String(e.sellerId)) } : null,
      })),
    });
  } catch (error) {
    console.error('Error listing exhibition entries:', error);
    res.status(500).json({ success: false, message: 'Failed to load entries' });
  }
};

/** PUT /exhibitions/:id/entries/:entryId  { status: 'accepted'|'rejected'|'pending', note? } */
exports.decideEntry = async (req, res) => {
  try {
    const status = req.body.status;
    if (!['accepted', 'rejected', 'pending'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Status must be accepted, rejected or pending' });
    }
    const x = await Exhibition.findById(req.params.id);
    const entry = x?.entries.id(req.params.entryId);
    if (!entry || entry.status === 'withdrawn') return res.status(404).json({ success: false, message: 'Entry not found' });
    entry.status = status;
    entry.note = String(req.body.note || '').slice(0, 300);
    entry.decidedAt = status === 'pending' ? null : new Date();
    await x.save();
    res.json({ success: true, message: `Entry ${status}` });
  } catch (error) {
    console.error('Error deciding exhibition entry:', error);
    res.status(500).json({ success: false, message: 'Failed to update the entry' });
  }
};

// ------------------------------------------------------------------ payouts ---

const PAYOUT_FLOW = {
  requested: ['processing', 'paid', 'rejected'],
  processing: ['paid', 'rejected'],
  paid: [],
  rejected: [],
};

exports.listPayouts = async (req, res) => {
  try {
    const filter = {};
    if (Payout.STATUSES.includes(req.query.status)) filter.status = req.query.status;
    const rows = await Payout.find(filter).sort({ createdAt: -1 }).limit(300).populate('sellerId', 'name email phone').lean();
    const totals = await Payout.aggregate([{ $group: { _id: '$status', amount: { $sum: '$amount' }, n: { $sum: 1 } } }]);
    res.json({
      success: true,
      data: rows.map((p) => ({
        id: String(p._id),
        reference: p.reference,
        amount: p.amount,
        status: p.status,
        bank: p.bank,
        sellerNote: p.sellerNote,
        adminNote: p.adminNote,
        transferReference: p.transferReference,
        handledBy: p.handledBy,
        paidAt: p.paidAt,
        createdAt: p.createdAt,
        nextStatuses: PAYOUT_FLOW[p.status] || [],
        seller: p.sellerId ? { id: String(p.sellerId._id), name: p.sellerId.name, email: p.sellerId.email, phone: p.sellerId.phone } : null,
      })),
      totals: Object.fromEntries(totals.map((t) => [t._id, { amount: t.amount, count: t.n }])),
    });
  } catch (error) {
    console.error('Error listing payouts:', error);
    res.status(500).json({ success: false, message: 'Failed to load payouts' });
  }
};

/** PUT /payouts/:id  { status, transferReference?, note? } */
exports.updatePayout = async (req, res) => {
  try {
    const payout = await Payout.findById(req.params.id);
    if (!payout) return res.status(404).json({ success: false, message: 'Payout not found' });
    const status = req.body.status;
    if (!(PAYOUT_FLOW[payout.status] || []).includes(status)) {
      return res.status(409).json({ success: false, message: `A ${payout.status} payout cannot move to ${status}` });
    }
    if (status === 'paid' && !String(req.body.transferReference || '').trim()) {
      return res.status(400).json({ success: false, message: 'Enter the bank transfer / UTR reference' });
    }
    if (status === 'rejected' && !String(req.body.note || '').trim()) {
      return res.status(400).json({ success: false, message: 'Tell the seller why the withdrawal was rejected' });
    }
    payout.status = status;
    if (req.body.transferReference) payout.transferReference = String(req.body.transferReference).trim().slice(0, 80);
    if (req.body.note !== undefined) payout.adminNote = String(req.body.note).slice(0, 300);
    if (status === 'paid') payout.paidAt = new Date();
    payout.handledBy = adminName(req);
    await payout.save();
    res.json({ success: true, message: `Payout ${status}` });
  } catch (error) {
    console.error('Error updating payout:', error);
    res.status(500).json({ success: false, message: 'Failed to update the payout' });
  }
};
