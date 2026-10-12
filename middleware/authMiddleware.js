const jwt = require('jsonwebtoken');
const Admin = require('../models/Admin');

const protect = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    try {
      token = req.headers.authorization.split(' ')[1];

      // Decode token
      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      // Find user and attach to request
      req.admin = await Admin.findById(decoded.id).select('-password');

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

module.exports = { protect, protectSeller, protectReviewer, protectBuyer, optionalBuyer };
