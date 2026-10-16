const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const DeliveryPerson = require('../models/DeliveryPerson');
const DeliveryTask = require('../models/DeliveryTask');
const pickup = require('../utils/pickupService');
const { storeImage } = require('../utils/cloudinary');
const { sendError } = require('./opsShared');

/**
 * The courier API, mounted at /api/delivery. It stands in for a real courier
 * provider: a delivery person signs in through the development-only mock
 * login and drives their tasks from the /courier page in the admin panel.
 */

function mockEnabled() {
  return process.env.DELIVERY_MOCK_ENABLED === 'true';
}

function courier(req) {
  return { type: 'delivery', id: String(req.deliveryPerson._id), name: req.deliveryPerson.name };
}

/** What a courier needs, without the seller's credit or admin notes. */
function serializeForCourier(task) {
  return {
    id: String(task._id),
    taskNumber: task.taskNumber,
    status: task.status,
    artwork: { title: task.artworkSnapshot?.title, artistName: task.artworkSnapshot?.artistName, imageUrl: task.artworkSnapshot?.imageUrl },
    seller: { name: task.sellerSnapshot?.name, phone: task.sellerSnapshot?.phone },
    pickupAddress: task.pickupAddress,
    instructions: task.instructions,
    scheduledFor: task.scheduledFor,
    pickupProof: task.pickupProof || [],
    acceptedAt: task.acceptedAt,
    arrivedAt: task.arrivedAt,
    pickedUpAt: task.pickedUpAt,
    deliveredAt: task.deliveredAt,
    history: (task.history || []).map((h) => ({ to: h.to, note: h.note, at: h.at })),
    createdAt: task.createdAt,
  };
}

exports.mockStatus = (req, res) => {
  res.json({ success: true, data: { mockEnabled: mockEnabled() } });
};

exports.listMockPeople = async (req, res) => {
  if (!mockEnabled()) return res.status(404).json({ success: false, message: 'Not found' });
  try {
    const people = await DeliveryPerson.find({ isActive: true }).select('name phone vehicle zone').sort({ name: 1 }).lean();
    res.json({ success: true, data: people.map((p) => ({ id: String(p._id), name: p.name, phone: p.phone, vehicle: p.vehicle, zone: p.zone })) });
  } catch (error) {
    sendError(res, error, 'courier-people');
  }
};

/** Development only: sign in as a delivery person without a password. */
exports.mockLogin = async (req, res) => {
  if (!mockEnabled()) return res.status(404).json({ success: false, message: 'Not found' });
  try {
    const id = req.body?.deliveryPersonId;
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ success: false, message: 'Choose a delivery person' });
    const person = await DeliveryPerson.findById(id);
    if (!person || !person.isActive) return res.status(404).json({ success: false, message: 'Delivery person not found' });
    const token = jwt.sign({ id: String(person._id), kind: 'delivery' }, process.env.JWT_SECRET, { expiresIn: '12h' });
    res.json({ success: true, data: { token, person: { id: String(person._id), name: person.name, phone: person.phone } } });
  } catch (error) {
    sendError(res, error, 'courier-login');
  }
};

exports.me = (req, res) => {
  const p = req.deliveryPerson;
  res.json({ success: true, data: { id: String(p._id), name: p.name, phone: p.phone, vehicle: p.vehicle, zone: p.zone } });
};

exports.listTasks = async (req, res) => {
  try {
    const filter = { deliveryPersonId: req.deliveryPerson._id };
    if (req.query.scope === 'done') filter.status = { $in: ['delivered', 'cancelled'] };
    else filter.status = { $in: ['assigned', 'accepted', 'arrived', 'picked_up'] };
    const tasks = await DeliveryTask.find(filter).sort({ scheduledFor: 1, createdAt: -1 }).limit(100).lean();
    res.json({ success: true, data: tasks.map(serializeForCourier) });
  } catch (error) {
    sendError(res, error, 'courier-tasks');
  }
};

exports.getTask = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Task not found' });
    const task = await DeliveryTask.findOne({ _id: req.params.id, deliveryPersonId: req.deliveryPerson._id }).lean();
    if (!task) return res.status(404).json({ success: false, message: 'Task not found' });
    res.json({ success: true, data: serializeForCourier(task) });
  } catch (error) {
    sendError(res, error, 'courier-task');
  }
};

function step(fn, message) {
  return async (req, res) => {
    try {
      const task = await fn(req.params.id, courier(req), req);
      res.json({ success: true, message, data: serializeForCourier(task.toObject ? task.toObject() : task) });
    } catch (error) {
      sendError(res, error, 'courier-step');
    }
  };
}

exports.accept = step((id, actor) => pickup.acceptTask(id, actor), 'Task accepted');
exports.arrived = step((id, actor) => pickup.markArrived(id, actor), 'Marked as arrived');
exports.addProof = step(async (id, actor, req) => {
  // Check ownership before spending an upload on someone else's task.
  const owned = await DeliveryTask.exists({ _id: id, deliveryPersonId: req.deliveryPerson._id });
  if (!owned) {
    const error = new Error('This task is not assigned to you');
    error.status = 403;
    throw error;
  }
  const url = await storeImage(req.body?.image, 'pickup-proof');
  return pickup.addPickupProof(id, actor, { url, note: req.body?.note });
}, 'Photo added');
exports.confirmPickup = step((id, actor) => pickup.confirmPickup(id, actor), 'Pickup confirmed');
exports.delivered = step((id, actor) => pickup.markDelivered(id, actor), 'Delivered to the review location');
