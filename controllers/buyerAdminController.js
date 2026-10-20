const Artwork = require('../models/Artwork');
const { buyerPriceInr } = require('../utils/buyerProjection');
const { getRate, inrToUsd } = require('../utils/currency');
const Buyer = require('../models/Buyer');
const Order = require('../models/Order');
const Payment = require('../models/Payment');
const BuyerNotification = require('../models/BuyerNotification');
const razorpay = require('../utils/razorpay');
const { sendMail, escapeHtml } = require('../utils/mailer');
const { renderInvoiceHtml } = require('../utils/invoice');
const { releaseArtworks } = require('../utils/reservation');
const { serializeOrder } = require('./buyerOrderController');

const PAID_STATUSES = ['confirmed', 'processing', 'packed', 'shipped', 'delivered', 'completed', 'returned'];

/**
 * Status transitions an admin may perform from the orders screen. Terminal
 * states are deliberately absent, and `refunded` is only reachable through the
 * refund action so a refund can never be recorded without a gateway reference.
 */
const TRANSITIONS = {
  pending_payment: ['payment_failed', 'cancelled'],
  payment_failed: ['cancelled'],
  confirmed: ['processing', 'cancelled'],
  processing: ['packed', 'shipped', 'cancelled'],
  packed: ['shipped', 'cancelled'],
  shipped: ['delivered', 'return_requested'],
  delivered: ['completed', 'return_requested'],
  completed: ['return_requested'],
  return_requested: ['returned', 'delivered'],
  returned: [],
  cancelled: [],
  refunded: [],
};

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parsePaging(query, fallbackLimit) {
  const limit = Math.min(Math.max(Number(query.limit) || fallbackLimit, 1), 100);
  const page = Math.max(Number(query.page) || 1, 1);
  return { limit, page, skip: (page - 1) * limit };
}

/**
 * @route GET /api/admin/buyer/buyers
 */
exports.listBuyers = async (req, res) => {
  try {
    const { limit, page, skip } = parsePaging(req.query, 20);
    const filter = {};
    const search = String(req.query.search || '').trim();
    if (search) {
      const pattern = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: pattern }, { email: pattern }, { phone: pattern }];
    }
    if (req.query.status === 'blocked') filter.isBlocked = true;
    if (req.query.status === 'active') filter.isBlocked = false;

    const [total, buyers] = await Promise.all([
      Buyer.countDocuments(filter),
      Buyer.find(filter)
        .select('name email phone avatar isBlocked newsletterOptIn addresses savedArtworks cart createdAt')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
    ]);

    // One grouped query for every buyer on the page, instead of an order count
    // query per row.
    const spend = await Order.aggregate([
      { $match: { buyerId: { $in: buyers.map((b) => b._id) }, status: { $in: PAID_STATUSES } } },
      {
        $group: {
          _id: '$buyerId',
          orderCount: { $sum: 1 },
          totalSpentUsd: { $sum: '$amounts.totalUsd' },
          lastOrderAt: { $max: '$createdAt' },
        },
      },
    ]);
    const spendById = new Map(spend.map((row) => [String(row._id), row]));

    res.status(200).json({
      success: true,
      data: buyers.map((buyer) => {
        const stats = spendById.get(String(buyer._id)) || { orderCount: 0, totalSpentUsd: 0, lastOrderAt: null };
        return {
          id: String(buyer._id),
          name: buyer.name,
          email: buyer.email,
          phone: buyer.phone || '',
          avatar: buyer.avatar || '',
          isBlocked: !!buyer.isBlocked,
          newsletterOptIn: !!buyer.newsletterOptIn,
          addressCount: buyer.addresses.length,
          savedCount: buyer.savedArtworks.length,
          cartCount: buyer.cart.length,
          orderCount: stats.orderCount,
          totalSpentUsd: Math.round(stats.totalSpentUsd * 100) / 100,
          lastOrderAt: stats.lastOrderAt,
          createdAt: buyer.createdAt,
        };
      }),
      pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    });
  } catch (error) {
    console.error('Error listing buyers:', error);
    res.status(500).json({ success: false, message: 'Failed to load buyers' });
  }
};

/**
 * @route GET /api/admin/buyer/buyers/:id
 */
exports.getBuyer = async (req, res) => {
  try {
    const buyer = await Buyer.findById(req.params.id).select('-password');
    if (!buyer) return res.status(404).json({ success: false, message: 'Buyer not found' });

    const [orders, payments] = await Promise.all([
      Order.find({ buyerId: buyer._id }).sort({ createdAt: -1 }).limit(25),
      Payment.find({ buyerId: buyer._id }).sort({ createdAt: -1 }).limit(25),
    ]);

    res.status(200).json({
      success: true,
      data: {
        id: String(buyer._id),
        name: buyer.name,
        email: buyer.email,
        phone: buyer.phone || '',
        avatar: buyer.avatar || '',
        isBlocked: !!buyer.isBlocked,
        newsletterOptIn: !!buyer.newsletterOptIn,
        addresses: buyer.addresses,
        savedArtworks: buyer.savedArtworks,
        createdAt: buyer.createdAt,
        orders: orders.map(serializeOrder),
        payments: payments.map((payment) => ({
          id: String(payment._id),
          orderNumber: payment.orderNumber,
          gatewayOrderId: payment.gatewayOrderId,
          gatewayPaymentId: payment.gatewayPaymentId,
          amountMinor: payment.amountMinor,
          currency: payment.currency,
          amountUsd: payment.amountUsd,
          status: payment.status,
          method: payment.method,
          capturedAt: payment.capturedAt,
          failureReason: payment.failureReason,
        })),
      },
    });
  } catch (error) {
    console.error('Error fetching buyer:', error);
    res.status(500).json({ success: false, message: 'Failed to load buyer' });
  }
};

/**
 * @route PUT /api/admin/buyer/buyers/:id/block
 */
exports.setBuyerBlocked = async (req, res) => {
  try {
    const isBlocked = !!req.body.isBlocked;
    const buyer = await Buyer.findByIdAndUpdate(
      req.params.id,
      { $set: { isBlocked } },
      { new: true }
    ).select('name email');
    if (!buyer) return res.status(404).json({ success: false, message: 'Buyer not found' });

    res.status(200).json({
      success: true,
      message: isBlocked ? 'Buyer blocked' : 'Buyer unblocked',
      data: { id: String(buyer._id), isBlocked },
    });
  } catch (error) {
    console.error('Error updating buyer block state:', error);
    res.status(500).json({ success: false, message: 'Failed to update buyer' });
  }
};

/**
 * @route GET /api/admin/buyer/orders
 */
exports.listOrders = async (req, res) => {
  try {
    const { limit, page, skip } = parsePaging(req.query, 20);
    const filter = {};
    // One status, or a comma-separated set (the returns queue asks for several).
    const statuses = String(req.query.status || '')
      .split(',')
      .map((value) => value.trim())
      .filter((value) => Order.ORDER_STATUSES.includes(value));
    if (statuses.length === 1) filter.status = statuses[0];
    else if (statuses.length > 1) filter.status = { $in: statuses };

    // Buyer-scoped search resolves to ids first; a text match on the order itself
    // is handled by orderNumber, which is what an admin actually pastes.
    if (String(req.query.search || '').trim()) {
      const search = String(req.query.search).trim();
      const buyers = await Buyer.find({
        $or: [
          { email: new RegExp(escapeRegex(search), 'i') },
          { name: new RegExp(escapeRegex(search), 'i') },
        ],
      }).select('_id');
      filter.$or = [
        { orderNumber: new RegExp(escapeRegex(search), 'i') },
        ...(buyers.length ? [{ buyerId: { $in: buyers.map((b) => b._id) } }] : []),
      ];
    }

    const [total, orders] = await Promise.all([
      Order.countDocuments(filter),
      Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('buyerId', 'name email'),
    ]);

    res.status(200).json({
      success: true,
      data: orders.map((order) => ({
        ...serializeOrder(order),
        nextStatuses: TRANSITIONS[order.status] || [],
        buyer: order.buyerId ? { name: order.buyerId.name, email: order.buyerId.email } : null,
      })),
      pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    });
  } catch (error) {
    console.error('Error listing orders (admin):', error);
    res.status(500).json({ success: false, message: 'Failed to load orders' });
  }
};

/**
 * @route GET /api/admin/buyer/orders/:id
 */
exports.getOrder = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id).populate('buyerId', 'name email phone');
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

    const payments = await Payment.find({ orderId: order._id }).sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      data: {
        ...serializeOrder(order),
        nextStatuses: TRANSITIONS[order.status] || [],
        buyer: order.buyerId
          ? { id: String(order.buyerId._id), name: order.buyerId.name, email: order.buyerId.email, phone: order.buyerId.phone }
          : null,
        payments: payments.map((payment) => ({
          id: String(payment._id),
          status: payment.status,
          gatewayOrderId: payment.gatewayOrderId,
          gatewayPaymentId: payment.gatewayPaymentId,
          gatewayRefundId: payment.gatewayRefundId,
          amountMinor: payment.amountMinor,
          currency: payment.currency,
          amountUsd: payment.amountUsd,
          method: payment.method,
          capturedAt: payment.capturedAt,
          refundedAt: payment.refundedAt,
          failureReason: payment.failureReason,
          events: payment.events.map((event) => ({ event: event.event, at: event.at })),
        })),
        invoicePath: `/api/admin/buyer/orders/${order._id}/invoice`,
      },
    });
  } catch (error) {
    console.error('Error fetching order (admin):', error);
    res.status(500).json({ success: false, message: 'Failed to load order' });
  }
};

/**
 * @desc    Print-ready tax invoice for any buyer order
 * @route   GET /api/admin/buyer/orders/:id/invoice
 */
exports.getOrderInvoice = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).send('Order not found');

    if (['pending_payment', 'payment_failed', 'cancelled'].includes(order.status)) {
      return res
        .status(409)
        .send('An invoice exists only once payment for this order has been completed.');
    }

    const buyer = await Buyer.findById(order.buyerId).select('name email');
    res.status(200).type('html').send(renderInvoiceHtml({ order, buyer }));
  } catch (error) {
    console.error('Error rendering invoice (admin):', error);
    res.status(500).send('Failed to render invoice');
  }
};

/**
 * @desc    Advance an order, appending a timeline entry
 * @route   POST /api/admin/buyer/orders/:id/status
 */
exports.updateOrderStatus = async (req, res) => {
  try {
    const { status, note = '' } = req.body;
    if (!Order.ORDER_STATUSES.includes(status)) {
      return res.status(400).json({ success: false, message: 'Unknown order status' });
    }

    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

    if (order.status === status) {
      return res.status(409).json({ success: false, message: `Order is already ${status}` });
    }
    if (!TRANSITIONS[order.status]?.includes(status)) {
      return res.status(409).json({
        success: false,
        message: `An order that is ${order.status} cannot move to ${status}`,
        allowed: TRANSITIONS[order.status] || [],
      });
    }

    if (status === 'refunded') {
      return res.status(400).json({
        success: false,
        message: 'Use the refund action so the refund is issued through the payment gateway',
      });
    }

    if (status === 'shipped') {
      if (!String(req.body.carrier || '').trim() || !String(req.body.awb || '').trim()) {
        return res.status(400).json({ success: false, message: 'carrier and awb are required to mark an order shipped' });
      }
      order.tracking.carrier = String(req.body.carrier).trim();
      order.tracking.awb = String(req.body.awb).trim();
      order.tracking.shippedAt = new Date();
    }

    if (status === 'delivered') {
      order.tracking.deliveredAt = new Date();
    }

    if (status === 'cancelled') {
      if (order.payment.gatewayPaymentId) {
        return res.status(409).json({
          success: false,
          message: 'Payment was captured on this order. Issue a refund instead of cancelling it.',
        });
      }
      order.cancelledAt = new Date();
      order.cancelReason = String(note || 'Cancelled by admin').slice(0, 500);
      await releaseArtworks(order.items.map((item) => item.artworkId), order.buyerId);
    }

    if (status === 'return_requested') {
      order.refund.status = 'requested';
      order.returnRequestedAt = order.returnRequestedAt || new Date();
    }
    if (status === 'returned') {
      order.refund.status = 'processing';
    }

    order.status = status;
    order.timeline.push({
      status,
      note: String(note).slice(0, 500),
      by: req.admin?.email || 'admin',
    });
    await order.save();

    await BuyerNotification.notify(order.buyerId, {
      kind: 'order',
      title: `Order ${order.orderNumber} is now ${status.replace(/_/g, ' ')}`,
      body: String(note || '').slice(0, 300),
      link: `/profile/orders/${order._id}`,
    });

    const buyer = await Buyer.findById(order.buyerId).select('name email');
    await sendMail({
      to: buyer?.email,
      subject: `Kalivo ${order.orderNumber} — ${status.replace(/_/g, ' ')}`,
      title: `Your order is ${status.replace(/_/g, ' ')}`,
      html:
        `<p>Dear ${escapeHtml(buyer?.name || 'Customer')},</p>` +
        `<p>Order <strong>${escapeHtml(order.orderNumber)}</strong> is now <strong>${escapeHtml(status.replace(/_/g, ' '))}</strong>.</p>` +
        `${order.tracking.awb ? `<p>Tracking: ${escapeHtml(order.tracking.carrier)} — ${escapeHtml(order.tracking.awb)}</p>` : ''}` +
        `${note ? `<p>${escapeHtml(String(note))}</p>` : ''}`,
    });

    res.status(200).json({
      success: true,
      message: 'Order updated',
      data: { ...serializeOrder(order), nextStatuses: TRANSITIONS[order.status] || [] },
    });
  } catch (error) {
    console.error('Error updating order status:', error);
    res.status(500).json({ success: false, message: 'Failed to update order' });
  }
};

/**
 * @desc    Issue a gateway refund for a captured order
 * @route   POST /api/admin/buyer/orders/:id/refund
 */
exports.refundOrder = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

    if (!order.payment.gatewayPaymentId) {
      return res.status(409).json({ success: false, message: 'No captured payment exists on this order' });
    }
    // A returned order is exactly the one that still owes the buyer their money.
    if (order.status === 'refunded' || order.refund?.status === 'refunded') {
      return res.status(409).json({ success: false, message: 'This order has already been refunded' });
    }

    const reason = String(req.body.reason || 'Refunded by Kalivo').slice(0, 300);
    const partial = Number(req.body.amountUsd);
    let amountMinor = order.amounts.chargeMinor;
    if (Number.isFinite(partial) && partial > 0) {
      // Minor units per USD: cents for a USD settlement, paise via the stored
      // fx rate for INR. Multiplying by 100 twice would inflate the refund.
      const minorUnitsPerUsd =
        order.amounts.currency === 'USD' ? 100 : Math.round((order.amounts.fxRate || 1) * 100);
      amountMinor = Math.round(partial * minorUnitsPerUsd);
      if (amountMinor > order.amounts.chargeMinor) {
        return res.status(400).json({
          success: false,
          message: `A refund cannot exceed the charged amount of ${order.amounts.chargeMinor} ${order.amounts.currency} minor units`,
        });
      }
    }

    const payment = await Payment.findOne({ orderId: order._id, status: 'captured' });
    if (!payment) {
      return res.status(409).json({ success: false, message: 'No captured payment record found for this order' });
    }

    order.refund.status = 'processing';
    order.refund.reason = reason;
    await order.save();

    let refund;
    try {
      refund = await razorpay.createRefund({
        paymentId: order.payment.gatewayPaymentId,
        amountMinor,
        currency: order.amounts.currency,
        reason,
      });
    } catch (error) {
      order.refund.status = 'failed';
      order.refund.reason = `Gateway error: ${error.message}`;
      order.timeline.push({ status: order.status, note: order.refund.reason, by: req.admin?.email || 'admin' });
      await order.save();
      if (error.code === 'PAYMENTS_NOT_CONFIGURED') {
        return res.status(503).json({ success: false, message: error.message, configurationError: true });
      }
      console.error('Refund failed at the gateway:', error.message);
      return res.status(502).json({ success: false, message: `The payment gateway rejected the refund: ${error.message}` });
    }

    payment.status = amountMinor < order.amounts.chargeMinor ? 'partially_refunded' : 'refunded';
    payment.gatewayRefundId = refund.id;
    payment.refundedAt = new Date();
    payment.events.push({ event: 'refund.created_by_admin', payload: { id: refund.id, amount: refund.amount } });
    await payment.save();

    await releaseArtworks(order.items.map((item) => item.artworkId), order.buyerId);

    order.status = 'refunded';
    order.refund.status = 'refunded';
    order.refund.gatewayRefundId = refund.id;
    order.refund.amountMinor = refund.amount ?? amountMinor;
    order.refund.at = new Date();
    order.timeline.push({ status: 'refunded', note: reason, by: req.admin?.email || 'admin' });
    await order.save();

    const buyer = await Buyer.findById(order.buyerId).select('name email');
    await BuyerNotification.notify(order.buyerId, {
      kind: 'payment',
      title: `Refund issued for ${order.orderNumber}`,
      body: 'The amount is on its way back to the original payment method.',
      link: `/profile/orders/${order._id}`,
    });
    await sendMail({
      to: buyer?.email,
      subject: `Kalivo ${order.orderNumber} — refund issued`,
      title: 'Your refund has been issued',
      html:
        `<p>Dear ${escapeHtml(buyer?.name || 'Customer')},</p>` +
        `<p>A refund of <strong>${escapeHtml(order.amounts.currency)} ${(Number(order.amounts.chargeMinor) / 100).toFixed(2)}</strong> ` +
        `for order <strong>${escapeHtml(order.orderNumber)}</strong> has been issued to your original payment method.</p>` +
        `<p>Banks typically settle it within 5–7 working days.</p>` +
        `<p>${escapeHtml(reason)}</p>`,
    });

    res.status(200).json({ success: true, message: 'Refund issued', data: serializeOrder(order) });
  } catch (error) {
    console.error('Error refunding order:', error);
    res.status(500).json({ success: false, message: 'Failed to issue refund' });
  }
};

/**
 * @route GET /api/admin/buyer/payments
 */
exports.listPayments = async (req, res) => {
  try {
    const { limit, page, skip } = parsePaging(req.query, 25);
    const filter = {};
    if (req.query.status && Payment.PAYMENT_STATUSES.includes(req.query.status)) {
      filter.status = req.query.status;
    }
    if (String(req.query.search || '').trim()) {
      const pattern = new RegExp(escapeRegex(String(req.query.search).trim()), 'i');
      filter.$or = [{ orderNumber: pattern }, { gatewayOrderId: pattern }, { gatewayPaymentId: pattern }];
    }

    const [total, payments] = await Promise.all([
      Payment.countDocuments(filter),
      Payment.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('buyerId', 'name email')
        .populate('orderId', 'status amounts'),
    ]);

    res.status(200).json({
      success: true,
      data: payments.map((payment) => ({
        id: String(payment._id),
        orderId: payment.orderId ? String(payment.orderId._id) : null,
        orderStatus: payment.orderId?.status || '',
        orderNumber: payment.orderNumber,
        buyer: payment.buyerId ? { name: payment.buyerId.name, email: payment.buyerId.email } : null,
        gatewayOrderId: payment.gatewayOrderId,
        gatewayPaymentId: payment.gatewayPaymentId,
        gatewayRefundId: payment.gatewayRefundId,
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        amountUsd: payment.amountUsd,
        fxRate: payment.fxRate,
        method: payment.method,
        status: payment.status,
        capturedAt: payment.capturedAt,
        refundedAt: payment.refundedAt,
        failureReason: payment.failureReason,
        createdAt: payment.createdAt,
      })),
      pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    });
  } catch (error) {
    console.error('Error listing payments:', error);
    res.status(500).json({ success: false, message: 'Failed to load payments' });
  }
};

/**
 * @desc    Buyer-scoped artwork list, so an admin can see what a collector owns
 *          and what is still on sale to them
 * @route   GET /api/admin/buyer/artworks
 */
exports.listSoldArtworks = async (req, res) => {
  try {
    const { limit, page, skip } = parsePaging(req.query, 25);
    const statuses = ['sold', 'reserved'];
    const filter = {
      status: statuses.includes(req.query.status) ? req.query.status : { $in: statuses },
    };
    if (String(req.query.search || '').trim()) {
      const pattern = new RegExp(escapeRegex(String(req.query.search).trim()), 'i');
      filter.$or = [{ title: pattern }, { artistName: pattern }];
    }

    const [total, artworks] = await Promise.all([
      Artwork.countDocuments(filter),
      Artwork.find(filter)
        .select('title artistName category price storefront status imageUrl reservedForBuyerId reservedUntil')
        .populate('reservedForBuyerId', 'name email')
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(limit),
    ]);

    const rate = await getRate();
    res.status(200).json({
      success: true,
      data: artworks.map((artwork) => ({
        id: String(artwork._id),
        title: artwork.title,
        artistName: artwork.artistName,
        category: artwork.category,
        // The buyer section of the panel works in dollars, like the storefront.
        price: inrToUsd(buyerPriceInr(artwork), rate),
        status: artwork.status,
        imageUrl: artwork.imageUrl,
        holder: artwork.reservedForBuyerId
          ? {
              id: String(artwork.reservedForBuyerId._id),
              name: artwork.reservedForBuyerId.name,
              email: artwork.reservedForBuyerId.email,
            }
          : null,
        reservedUntil: artwork.reservedUntil,
        updatedAt: artwork.updatedAt,
      })),
      pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    });
  } catch (error) {
    console.error('Error listing sold artworks:', error);
    res.status(500).json({ success: false, message: 'Failed to load sold artworks' });
  }
};
