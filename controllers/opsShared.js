const { paiseToRupees } = require('../utils/money');

/** Shared bits for the pickup, verification, wallet and withdrawal controllers. */

function sendError(res, error, label) {
  const status = error?.status && error.status >= 400 && error.status < 600 ? error.status : 500;
  if (status >= 500) console.error(`[${label}]`, error);
  res.status(status).json({
    success: false,
    message: status >= 500 && !error?.status ? 'Something went wrong, please try again' : error.message,
  });
}

function adminActor(req) {
  return { type: 'admin', id: String(req.admin._id), name: req.admin.email || req.admin.name || 'admin' };
}

function paging(query, { defaultLimit = 20, maxLimit = 100 } = {}) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, parseInt(query.limit, 10) || defaultLimit));
  return { page, limit, skip: (page - 1) * limit };
}

function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const rupees = paiseToRupees;

module.exports = { sendError, adminActor, paging, escapeRegex, rupees };
