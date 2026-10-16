const mongoose = require('mongoose');
const Artwork = require('../models/Artwork');
const Seller = require('../models/Seller');
const DeliveryPerson = require('../models/DeliveryPerson');
const DeliveryTask = require('../models/DeliveryTask');
const AuditLog = require('../models/AuditLog');
const pickup = require('../utils/pickupService');
const { sendError, adminActor, paging, escapeRegex, rupees } = require('./opsShared');

/** Admin → Delivery. Mounted at /api/admin/delivery behind protect + requireSuperadmin. */

function serializeTask(task) {
  const person = task.deliveryPersonId && typeof task.deliveryPersonId === 'object' && task.deliveryPersonId.name
    ? task.deliveryPersonId
    : null;
  return {
    id: String(task._id),
    taskNumber: task.taskNumber,
    status: task.status,
    artworkId: String(task.artworkId?._id || task.artworkId),
    sellerId: String(task.sellerId?._id || task.sellerId),
    artwork: task.artworkSnapshot,
    seller: task.sellerSnapshot,
    deliveryPerson: person
      ? { id: String(person._id), name: person.name, phone: person.phone, vehicle: person.vehicle }
      : null,
    deliveryPersonId: task.deliveryPersonId ? String(task.deliveryPersonId._id || task.deliveryPersonId) : null,
    pickupAddress: task.pickupAddress,
    instructions: task.instructions,
    adminNotes: task.adminNotes,
    scheduledFor: task.scheduledFor,
    acceptedAt: task.acceptedAt,
    arrivedAt: task.arrivedAt,
    pickedUpAt: task.pickedUpAt,
    deliveredAt: task.deliveredAt,
    cancelledAt: task.cancelledAt,
    cancelReason: task.cancelReason,
    credit: rupees(task.creditPaise || 0),
    creditPaise: task.creditPaise || 0,
    commissionPercent: task.commissionPercent || 0,
    pickupProof: task.pickupProof || [],
    history: task.history || [],
    createdBy: task.createdBy,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function serializePerson(person, load = 0) {
  return {
    id: String(person._id),
    name: person.name,
    phone: person.phone,
    email: person.email,
    vehicle: person.vehicle,
    zone: person.zone,
    isActive: person.isActive,
    isMock: person.isMock,
    activeTasks: load,
    createdAt: person.createdAt,
  };
}

exports.serializeTask = serializeTask;

exports.getSummary = async (req, res) => {
  try {
    const rows = await DeliveryTask.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]);
    const by = Object.fromEntries(rows.map((r) => [r._id, r.n]));
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const [deliveredToday, people] = await Promise.all([
      DeliveryTask.countDocuments({ deliveredAt: { $gte: startOfDay } }),
      DeliveryPerson.countDocuments({ isActive: true }),
    ]);
    res.json({
      success: true,
      data: {
        total: rows.reduce((sum, r) => sum + r.n, 0),
        pendingAssignment: by.pending_assignment || 0,
        assigned: by.assigned || 0,
        inProgress: (by.accepted || 0) + (by.arrived || 0),
        pickedUp: by.picked_up || 0,
        delivered: by.delivered || 0,
        cancelled: by.cancelled || 0,
        deliveredToday,
        activeDeliveryPeople: people,
      },
    });
  } catch (error) {
    sendError(res, error, 'delivery-summary');
  }
};

exports.listTasks = async (req, res) => {
  try {
    const { page, limit, skip } = paging(req.query);
    const filter = {};
    if (DeliveryTask.STATUSES.includes(req.query.status)) filter.status = req.query.status;
    if (req.query.status === 'active') filter.status = { $in: ['assigned', 'accepted', 'arrived', 'picked_up'] };
    if (mongoose.isValidObjectId(req.query.deliveryPersonId)) filter.deliveryPersonId = req.query.deliveryPersonId;
    if (req.query.from || req.query.to) {
      filter.createdAt = {};
      if (req.query.from) filter.createdAt.$gte = new Date(req.query.from);
      if (req.query.to) filter.createdAt.$lte = new Date(`${req.query.to}T23:59:59.999Z`);
    }
    const q = String(req.query.search || '').trim();
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      filter.$or = [
        { taskNumber: rx },
        { 'artworkSnapshot.title': rx },
        { 'sellerSnapshot.name': rx },
        { 'sellerSnapshot.phone': rx },
        { 'pickupAddress.city': rx },
        { 'pickupAddress.pincode': rx },
      ];
    }
    const [rows, total] = await Promise.all([
      DeliveryTask.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('deliveryPersonId', 'name phone vehicle')
        .select('-history -pickupProof')
        .lean(),
      DeliveryTask.countDocuments(filter),
    ]);
    res.json({ success: true, data: rows.map(serializeTask), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    sendError(res, error, 'delivery-list');
  }
};

exports.getTask = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Task not found' });
    const task = await DeliveryTask.findById(req.params.id).populate('deliveryPersonId', 'name phone vehicle').lean();
    if (!task) return res.status(404).json({ success: false, message: 'Task not found' });
    const audit = await AuditLog.find({ entityType: 'DeliveryTask', entityId: String(task._id) }).sort({ createdAt: 1 }).lean();
    res.json({ success: true, data: { ...serializeTask(task), audit } });
  } catch (error) {
    sendError(res, error, 'delivery-get');
  }
};

/** Sellers who have at least one artwork that can be collected now. */
exports.listEligibleSellers = async (req, res) => {
  try {
    const live = await DeliveryTask.find({ liveArtworkKey: { $type: 'string' } }).distinct('artworkId');
    const sellerIds = await Artwork.find({
      status: { $in: pickup.ELIGIBLE_ARTWORK_STATUSES },
      'acquisition.status': { $in: ['none', null] },
      _id: { $nin: live },
    }).distinct('sellerId');
    const sellers = await Seller.find({ _id: { $in: sellerIds } }).select('name phone email city state').sort({ name: 1 }).lean();
    res.json({
      success: true,
      data: sellers.map((s) => ({ id: String(s._id), name: s.name, phone: s.phone, email: s.email, city: s.city, state: s.state })),
    });
  } catch (error) {
    sendError(res, error, 'delivery-eligible-sellers');
  }
};

/** The chosen seller's artworks that can be collected (offer accepted, no live task, or open for resubmission). */
exports.listEligibleArtworks = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.query.sellerId)) return res.status(400).json({ success: false, message: 'Choose a seller' });
    const live = await DeliveryTask.find({ liveArtworkKey: { $type: 'string' }, sellerId: req.query.sellerId }).distinct('artworkId');
    const ProductPhysicalReview = require('../models/ProductPhysicalReview');
    const resubmittable = await ProductPhysicalReview.aggregate([
      { $match: { sellerId: new mongoose.Types.ObjectId(String(req.query.sellerId)) } },
      { $sort: { createdAt: -1 } },
      { $group: { _id: '$artworkId', status: { $first: '$status' }, nextStep: { $first: '$nextStep' } } },
      { $match: { status: 'rejected', nextStep: 'resubmission_allowed' } },
    ]);
    const artworks = await Artwork.find({
      sellerId: req.query.sellerId,
      _id: { $nin: live },
      $or: [
        { status: { $in: pickup.ELIGIBLE_ARTWORK_STATUSES }, 'acquisition.status': { $in: ['none', null] } },
        { _id: { $in: resubmittable.map((r) => r._id) } },
      ],
    })
      .select('title artistName imageUrl price status location acquisition')
      .sort({ updatedAt: -1 })
      .lean();
    const seller = await Seller.findById(req.query.sellerId).select('city state location').lean();
    res.json({
      success: true,
      data: {
        artworks: artworks.map((a) => ({
          id: String(a._id),
          title: a.title,
          artistName: a.artistName,
          imageUrl: a.imageUrl,
          priceInr: a.price,
          status: a.status,
          location: a.location,
          resubmission: a.acquisition?.status === 'rejected',
        })),
        suggestedAddress: { line1: seller?.location || '', city: seller?.city || '', state: seller?.state || '' },
      },
    });
  } catch (error) {
    sendError(res, error, 'delivery-eligible-artworks');
  }
};

exports.createTask = async (req, res) => {
  try {
    const task = await pickup.createTask(adminActor(req), req.body || {});
    const fresh = await DeliveryTask.findById(task._id).populate('deliveryPersonId', 'name phone vehicle').lean();
    res.status(201).json({ success: true, message: `Pickup ${task.taskNumber} created`, data: serializeTask(fresh) });
  } catch (error) {
    sendError(res, error, 'delivery-create');
  }
};

exports.assignTask = async (req, res) => {
  try {
    const { task } = await pickup.assignTask(req.params.id, adminActor(req), req.body?.deliveryPersonId);
    const fresh = await DeliveryTask.findById(task._id).populate('deliveryPersonId', 'name phone vehicle').lean();
    res.json({ success: true, message: 'Delivery person assigned', data: serializeTask(fresh) });
  } catch (error) {
    sendError(res, error, 'delivery-assign');
  }
};

exports.cancelTask = async (req, res) => {
  try {
    const task = await pickup.cancelTask(req.params.id, adminActor(req), req.body?.reason);
    res.json({ success: true, message: 'Pickup cancelled', data: serializeTask(task.toObject()) });
  } catch (error) {
    sendError(res, error, 'delivery-cancel');
  }
};

/* ── Delivery people ── */

exports.listPeople = async (req, res) => {
  try {
    const people = await DeliveryPerson.find().sort({ isActive: -1, name: 1 }).lean();
    const loads = await DeliveryTask.aggregate([
      { $match: { status: { $in: ['assigned', 'accepted', 'arrived', 'picked_up'] }, deliveryPersonId: { $ne: null } } },
      { $group: { _id: '$deliveryPersonId', n: { $sum: 1 } } },
    ]);
    const load = Object.fromEntries(loads.map((l) => [String(l._id), l.n]));
    res.json({ success: true, data: people.map((p) => serializePerson(p, load[String(p._id)] || 0)) });
  } catch (error) {
    sendError(res, error, 'delivery-people');
  }
};

function personFields(body = {}) {
  const fields = {};
  for (const key of ['name', 'phone', 'email', 'vehicle', 'zone']) {
    if (body[key] !== undefined) fields[key] = String(body[key]).trim();
  }
  if (body.isActive !== undefined) fields.isActive = Boolean(body.isActive);
  return fields;
}

exports.createPerson = async (req, res) => {
  try {
    const fields = personFields(req.body);
    if (!fields.name || !/^\+?\d{10,13}$/.test(fields.phone || '')) {
      return res.status(400).json({ success: false, message: 'Name and a valid phone number are required' });
    }
    const person = await DeliveryPerson.create({ ...fields, isMock: true });
    res.status(201).json({ success: true, message: 'Delivery person added', data: serializePerson(person) });
  } catch (error) {
    sendError(res, error, 'delivery-person-create');
  }
};

exports.updatePerson = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Not found' });
    const fields = personFields(req.body);
    if (fields.phone !== undefined && !/^\+?\d{10,13}$/.test(fields.phone)) {
      return res.status(400).json({ success: false, message: 'Enter a valid phone number' });
    }
    const person = await DeliveryPerson.findByIdAndUpdate(req.params.id, { $set: fields }, { returnDocument: 'after', runValidators: true });
    if (!person) return res.status(404).json({ success: false, message: 'Not found' });
    res.json({ success: true, message: 'Saved', data: serializePerson(person) });
  } catch (error) {
    sendError(res, error, 'delivery-person-update');
  }
};
