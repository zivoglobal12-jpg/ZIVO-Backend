const jwt = require('jsonwebtoken');
const Admin = require('../models/Admin');
const { apiAreasFor } = require('../utils/adminPages');

/**
 * API areas a buyer_admin (the storefront sub-admin) may reach. Matched on whole
 * path segments, so '/api/admin/buyer' does not also admit '/api/admin/buyers…'.
 */
const BUYER_ADMIN_AREAS = [
  '/api/admin/buyer',
  '/api/buyer-offers',
  '/api/site/admin',
  '/api/auth/profile',
  '/api/auth/change-password',
  '/api/auth/activity',
];

function withinArea(path, area) {
  return path === area || path.startsWith(`${area}/`);
}

function canReach(admin, originalUrl) {
  const path = String(originalUrl || '').split('?')[0];
  if (admin.role === 'buyer_admin') return BUYER_ADMIN_AREAS.some((area) => withinArea(path, area));
  // An employee reaches only the APIs of the pages the main admin gave them.
  if (admin.role === 'employee') return apiAreasFor(admin.permissions).some((area) => withinArea(path, area));
  return true;
}

const protect = async (req, res, next) => {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'Not authorized, no token' });
  }

  let admin;
  try {
    const decoded = jwt.verify(header.split(' ')[1], process.env.JWT_SECRET);
    admin = await Admin.findById(decoded.id).select('-password');
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Not authorized, token failed' });
  }

  // A deleted or switched-off account must stop working even with a valid token.
  if (!admin || admin.isActive === false) {
    return res.status(401).json({ success: false, message: 'This admin account is no longer active' });
  }
  if (!canReach(admin, req.originalUrl)) {
    return res.status(403).json({
      success: false,
      message: admin.role === 'employee' ? 'You do not have access to this page. Ask the main admin.' : 'Buyer admins can only manage the buyer storefront',
    });
  }

  req.admin = admin;
  next();
};

/**
 * Keeps the buyer sub-admin out of main-panel areas. Employees pass when
 * `protect` already allowed the path (it is one of their pages).
 */
const requireSuperadmin = (req, res, next) => {
  if (req.admin?.role === 'buyer_admin') {
    return res.status(403).json({ success: false, message: 'Only the main admin can do this' });
  }
  next();
};

/** Only the main (owner) admin: managing employees and buyer admins. */
const requireOwner = (req, res, next) => {
  const role = req.admin?.role || 'superadmin';
  if (role !== 'superadmin') {
    return res.status(403).json({ success: false, message: 'Only the main admin can do this' });
  }
  next();
};

const protectSeller = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    try {
      token = req.headers.authorization.split(' ')[1];

      // Decode token
      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      const Seller = require('../models/Seller');
      // Find seller and attach to request
      const seller = await Seller.findById(decoded.id).select('-password');
      if (!seller) {
        return res.status(401).json({ success: false, message: 'Not authorized, user not found' });
      }
      req.seller = seller;

      next();
    } catch (error) {
      console.error(error);
      res.status(401).json({ success: false, message: 'Not authorized, token failed' });
    }
  }

  if (!token) {
    res.status(401).json({ success: false, message: 'Not authorized, no token' });
  }
};

const protectReviewer = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    try {
      token = req.headers.authorization.split(' ')[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      
      const Reviewer = require('../models/Reviewer');
      req.reviewer = await Reviewer.findById(decoded.id).select('-password');

      if (!req.reviewer) {
        return res.status(401).json({ success: false, message: 'Not authorized, reviewer account no longer exists' });
      }

      next();
    } catch (error) {
      console.error(error);
      res.status(401).json({ success: false, message: 'Not authorized, token failed' });
    }
  }

  if (!token) {
    res.status(401).json({ success: false, message: 'Not authorized, no token' });
  }
};

const protectBuyer = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    try {
      token = req.headers.authorization.split(' ')[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      
      const Buyer = require('../models/Buyer');
      req.buyer = await Buyer.findById(decoded.id).select('-password');

      if (!req.buyer) {
        return res.status(401).json({ success: false, message: 'Not authorized, buyer account not found' });
      }

      next();
    } catch (error) {
      console.error(error);
      res.status(401).json({ success: false, message: 'Not authorized, token failed' });
    }
  }

  if (!token) {
    res.status(401).json({ success: false, message: 'Not authorized, no token' });
  }
};

/**
 * Personalises public storefront responses when a buyer happens to be signed in.
 * Never rejects: an absent, malformed or expired token is simply an anonymous
 * request, because the catalog itself is public.
 */
const optionalBuyer = async (req, res, next) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer')) return next();
  try {
    const decoded = jwt.verify(header.split(' ')[1], process.env.JWT_SECRET);
    const Buyer = require('../models/Buyer');
    const buyer = await Buyer.findById(decoded.id).select('-password');
    if (buyer && !buyer.isBlocked) req.buyer = buyer;
  } catch (error) {
    // Anonymous request; the token was invalid and the page is public anyway.
  }
  return next();
};

/**
 * Courier tokens carry `kind: 'delivery'`, so a seller, buyer or admin token
 * can never be used on the courier API even if the ids collided.
 */
const protectDelivery = async (req, res, next) => {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'Not authorized, no token' });
  }
  try {
    const decoded = jwt.verify(header.split(' ')[1], process.env.JWT_SECRET);
    if (decoded.kind !== 'delivery') throw new Error('wrong token kind');
    const DeliveryPerson = require('../models/DeliveryPerson');
    const person = await DeliveryPerson.findById(decoded.id);
    if (!person || !person.isActive) {
      return res.status(401).json({ success: false, message: 'This delivery account is not active' });
    }
    req.deliveryPerson = person;
    return next();
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Not authorized, token failed' });
  }
};

module.exports = { protect, requireSuperadmin, requireOwner, protectSeller, protectReviewer, protectBuyer, optionalBuyer, protectDelivery };
