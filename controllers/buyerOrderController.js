const Artwork = require('../models/Artwork');
const { buyerPriceInr, isBuyable } = require('../utils/buyerProjection');
const { getRate, inrToUsd, usdToInr } = require('../utils/currency');
const ArtworkOffer = require('../models/ArtworkOffer');
const Buyer = require('../models/Buyer');
const Order = require('../models/Order');
const Payment = require('../models/Payment');
const BuyerNotification = require('../models/BuyerNotification');
const razorpay = require('../utils/razorpay');
const { renderInvoiceHtml } = require('../utils/invoice');
const { computeAmounts } = require('../utils/pricing');
const { applyCoupon } = require('../utils/coupons');
const {
  claimArtwork,
  releaseArtworks,
  sweepStaleCommerceState,
} = require('../utils/reservation');

const RESERVATION_WINDOW_MINUTES = Number(process.env.CHECKOUT_RESERVATION_MINUTES) || 20;

function reservationExpiry() {
  return new Date(Date.now() + RESERVATION_WINDOW_MINUTES * 60 * 1000);
}

/**
 * `priceUsd` is what the buyer pays for this line; `priceInr` is what the
 * seller earns from it — the listing price, or the agreed dollar price
 * converted at checkout's rate when an offer set it.
 */
function snapshotItem(artwork, priceUsd, priceInr) {
  return {
    artworkId: artwork._id,
    sellerId: artwork.sellerId?._id || artwork.sellerId || null,
    title: artwork.title,
    artistName: artwork.artistName,
    category: artwork.category,
    medium: artwork.medium,
    dimensions: artwork.dimensions,
    year: artwork.year,
    condition: artwork.condition,
    certificateNumber: artwork.certificateNumber,
    imageUrl: artwork.imageUrl,
    priceUsd,
    priceInr,
  };
}

function addressFromDocument(address) {
  return {
    label: address.label || 'Home',
    recipient: address.recipient,
    phone: address.phone || '',
    line1: address.line1,
    line2: address.line2 || '',
    city: address.city,
    state: address.state || '',
    postalCode: address.postalCode,
    country: (!address.country || address.country === 'India') ? 'United States' : address.country,
  };
}

function validateInlineAddress(body) {
  const required = ['recipient', 'phone', 'line1', 'city', 'postalCode'];
  const missing = required.filter((field) => !String(body[field] ?? '').trim());
  if (missing.length) {
    return `Shipping address is incomplete: ${missing.join(', ')} required`;
  }
  return null;
}

/** The courier needs a number for every delivery, so an order cannot be placed without one. */
function requirePhone(resolved) {
  if (resolved.address && !String(resolved.address.phone || '').trim()) {
    return { error: 'Add a mobile number to this delivery address so the courier can reach you.', phoneRequired: true };
  }
  return resolved;
}

async function resolveAddress(buyer, body) {
  return requirePhone(await resolveAddressRaw(buyer, body));
}

async function resolveAddressRaw(buyer, body) {
  if (body.addressId) {
    const address = buyer.addresses.id(body.addressId);
    if (!address) return { error: 'Saved address not found' };
    return { address: addressFromDocument(address) };
  }
  if (body.shippingAddress) {
    const invalid = validateInlineAddress(body.shippingAddress);
    if (invalid) return { error: invalid };
    return { address: addressFromDocument({ ...body.shippingAddress, label: body.shippingAddress.label || 'Delivery' }) };
  }
  const fallback =
    buyer.addresses.find((a) => a.isDefaultShipping) || buyer.addresses[0];
  if (!fallback) return { error: 'No shipping address on file. Add one and try again.' };
  return { address: addressFromDocument(fallback) };
}

/**
 * @desc    Lock the artworks, create the order and open a Razorpay order.
 *
 *          Two buyers can never end up owning the same piece: every artwork is
 *          claimed with a compare-and-set on `{ _id, status: 'active' }`, and a
 *          lost claim rolls back the pieces already claimed in this request
 *          instead of leaving them stranded off-sale.
 *
 * @route   POST /api/buyer/checkout
 * @access  Private (buyer)
 */
exports.checkout = async (req, res) => {
  const claimed = [];

  try {
    await sweepStaleCommerceState();

    const buyer = await Buyer.findById(req.buyer._id);
    if (!buyer) return res.status(404).json({ success: false, message: 'Account not found' });
    if (buyer.isBlocked) {
      return res.status(403).json({ success: false, message: 'This account cannot place orders' });
    }

    const { address, error: addressError, phoneRequired } = await resolveAddress(buyer, req.body);
    if (addressError) return res.status(400).json({ success: false, message: addressError, phoneRequired: Boolean(phoneRequired) });

    // An accepted offer buys a single piece at the negotiated price; otherwise the
    // order is built from the available lines of the cart.
    let planned = [];
    let offer = null;
    const rate = await getRate();

    if (req.body.offerId) {
      offer = await ArtworkOffer.findById(req.body.offerId);
      if (!offer || String(offer.buyerId) !== String(buyer._id)) {
        return res.status(404).json({ success: false, message: 'Offer not found' });
      }
      if (offer.status !== 'accepted') {
        return res.status(409).json({
          success: false,
          message: `This offer is ${offer.status}; only an accepted offer can be purchased`,
        });
      }
      if (offer.acceptedExpiresAt && offer.acceptedExpiresAt < new Date()) {
        return res.status(410).json({ success: false, message: 'The payment window for this offer has closed' });
      }
      if (offer.orderId) {
        return res.status(409).json({ success: false, message: 'This offer has already been used to place an order' });
      }

      const artwork = await Artwork.findById(offer.artworkId).populate('sellerId', 'name');
      if (!artwork) return res.status(404).json({ success: false, message: 'Artwork not found' });
      const agreedUsd = offer.acceptedPriceUsd || offer.amountUsd;
      planned = [{ artwork, priceUsd: agreedUsd, priceInr: usdToInr(agreedUsd, rate) }];
    } else {
      const cartArtworks = await Artwork.find({
        _id: { $in: buyer.cart.map((line) => line.artwork) },
      }).populate('sellerId', 'name');

      const byId = new Map(cartArtworks.map((a) => [String(a._id), a]));
      for (const line of buyer.cart) {
        const artwork = byId.get(String(line.artwork));
        if (isBuyable(artwork)) {
          planned.push({ artwork, priceUsd: inrToUsd(buyerPriceInr(artwork), rate), priceInr: buyerPriceInr(artwork) });
        }
      }
    }

    if (!planned.length) {
      return res.status(400).json({
        success: false,
        message: 'There is nothing available to order right now. Remove unavailable artworks and try again.',
      });
    }

    const until = reservationExpiry();
    for (const entry of planned) {
      const claim = await claimArtwork(entry.artwork._id, buyer._id, until);
      if (!claim.ok) {
        await releaseArtworks(claimed.map((e) => e.artwork._id), buyer._id);
        return res.status(409).json({
          success: false,
          message: `"${entry.artwork.title}" was taken while you were checking out. Please review your cart.`,
          artworkId: String(entry.artwork._id),
        });
      }
      claimed.push(entry);
    }

    const listSubtotalUsd = claimed.reduce((sum, entry) => sum + inrToUsd(buyerPriceInr(entry.artwork), rate), 0);
    const negotiatedSubtotalUsd = claimed.reduce((sum, entry) => sum + Number(entry.priceUsd || 0), 0);

    // A coupon applies to cart purchases only; an accepted offer is already a
    // bespoke price. It is re-validated here so the browser cannot name its own discount.
    let couponDiscountUsd = 0;
    let promoCode = '';
    if (!offer && req.body.couponCode) {
      const { coupon, discountUsd, error: couponError } = await applyCoupon(req.body.couponCode, listSubtotalUsd, {
        buyerId: buyer._id,
      });
      if (couponError) {
        await releaseArtworks(claimed.map((e) => e.artwork._id), buyer._id);
        claimed.length = 0;
        return res.status(400).json({ success: false, message: couponError });
      }
      couponDiscountUsd = discountUsd;
      promoCode = coupon.code;
    }

    const amounts = computeAmounts({
      // Priced on list figures so the invoice can show the negotiated saving as a
      // discount line; passing the already-discounted lines here would subtract it twice.
      lines: claimed.map((entry) => ({ priceUsd: inrToUsd(buyerPriceInr(entry.artwork), rate) })),
      discountUsd: listSubtotalUsd - negotiatedSubtotalUsd + couponDiscountUsd,
    });

    const orderNumber = await Order.nextOrderNumber();

    let gateway;
    try {
      gateway = await razorpay.createGatewayOrder({
        amountUsd: amounts.totalUsd,
        receipt: orderNumber,
        notes: { orderNumber, buyerId: String(buyer._id) },
      });
    } catch (error) {
      await releaseArtworks(claimed.map((e) => e.artwork._id), buyer._id);
      if (error.code === 'PAYMENTS_NOT_CONFIGURED') {
        return res.status(503).json({
          success: false,
          message: error.message,
          configurationError: true,
        });
      }
      if (error.code === 'AMOUNT_ABOVE_LIMIT') {
        console.error(
          `[checkout] Razorpay rejected ${error.amountMinor} ${error.currency} minor units: above the account's transaction limit`
        );
        return res.status(400).json({ success: false, message: error.message, amountAboveLimit: true });
      }
      throw error;
    }

    const order = await Order.create({
      orderNumber,
      buyerId: buyer._id,
      items: claimed.map((entry) => snapshotItem(entry.artwork, entry.priceUsd, entry.priceInr)),
      amounts: {
        subtotalUsd: amounts.subtotalUsd,
        shippingUsd: amounts.shippingUsd,
        taxUsd: amounts.taxUsd,
        discountUsd: amounts.discountUsd,
        totalUsd: amounts.totalUsd,
        chargeMinor: gateway.amountMinor,
        currency: gateway.currency,
        fxRate: gateway.fxRate,
      },
      shippingAddress: address,
      promoCode,
      billingAddress: req.body.billingSameAsShipping === false && req.body.billingAddress
        ? addressFromDocument(req.body.billingAddress)
        : address,
      status: 'pending_payment',
      expiresAt: until,
      timeline: [
        {
          status: 'pending_payment',
          note: `Order placed. ${RESERVATION_WINDOW_MINUTES}-minute payment window.`,
          by: 'buyer',
        },
      ],
      payment: {
        gateway: 'razorpay',
        gatewayOrderId: gateway.order.id,
      },
      buyerNotes: String(req.body.notes || '').slice(0, 500),
    });

    await Payment.create({
      orderId: order._id,
      orderNumber: order.orderNumber,
      buyerId: buyer._id,
      gateway: 'razorpay',
      gatewayOrderId: gateway.order.id,
      amountMinor: gateway.amountMinor,
      currency: gateway.currency,
      amountUsd: amounts.totalUsd,
      fxRate: gateway.fxRate,
      status: 'created',
    });

    if (offer) {
      offer.orderId = order._id;
      await offer.save();
    }

    // The cart survives a failed payment so the buyer can retry, but the pieces
    // that made it into this order are no longer the cart's to show.
    if (!offer) {
      const orderedIds = order.items.map((item) => item.artworkId);
      await Buyer.updateOne(
        { _id: buyer._id },
        { $pull: { cart: { artwork: { $in: orderedIds } } } }
      );
    }

    res.status(201).json({
      success: true,
      message: 'Order created. Complete the payment to confirm your purchase.',
      data: {
        order: exports.serializeOrder(order),
        checkout: {
          keyId: razorpay.getPublicKey(),
          gatewayOrderId: gateway.order.id,
          amountMinor: gateway.amountMinor,
          currency: gateway.currency,
          name: buyer.name,
          email: buyer.email,
          contact: address.phone || buyer.phone || '',
          orderNumber: order.orderNumber,
          expiresAt: until,
        },
      },
    });
  } catch (error) {
    console.error('Error creating checkout:', error);
    if (claimed.length) {
      await releaseArtworks(claimed.map((e) => e.artwork._id), req.buyer._id);
    }
    res.status(500).json({ success: false, message: 'Checkout failed. No payment was taken.' });
  }
};

const RETURN_WINDOW_DAYS = 14;

/** The window requestReturn enforces, so the buyer is never offered a return that cannot land. */
function returnWindowOpen(order) {
  if (!Order.RETURNABLE_STATUSES.includes(order.status)) return false;
  const deliveredAt = order.tracking.deliveredAt ? new Date(order.tracking.deliveredAt) : order.updatedAt;
  return (Date.now() - new Date(deliveredAt).getTime()) / (24 * 60 * 60 * 1000) <= RETURN_WINDOW_DAYS;
}

function serializeOrder(order) {
  return {
    id: String(order._id),
    orderNumber: order.orderNumber,
    status: order.status,
    items: order.items.map((item) => ({
      artworkId: String(item.artworkId),
      title: item.title,
      artistName: item.artistName,
      category: item.category,
      medium: item.medium,
      dimensions: item.dimensions,
      year: item.year,
      condition: item.condition,
      certificateNumber: item.certificateNumber,
      imageUrl: item.imageUrl,
      priceUsd: item.priceUsd,
    })),
    amounts: order.amounts,
    shippingAddress: order.shippingAddress,
    billingAddress: order.billingAddress,
    timeline: order.timeline,
    tracking: order.tracking,
    refund: order.refund,
    cancelReason: order.cancelReason,
    returnReason: order.returnReason,
    buyerNotes: order.buyerNotes,
    payment: {
      gateway: order.payment.gateway,
      gatewayOrderId: order.payment.gatewayOrderId,
      gatewayPaymentId: order.payment.gatewayPaymentId,
      paidAt: order.payment.paidAt,
    },
    canPay: order.status === 'pending_payment' && (!order.expiresAt || order.expiresAt > new Date()),
    expiresAt: order.expiresAt,
    canCancel:
      Order.CANCELLABLE_STATUSES.includes(order.status) && !order.payment.gatewayPaymentId,
    canReturn: returnWindowOpen(order),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

exports.serializeOrder = serializeOrder;

/**
 * @route GET /api/buyer/orders
 */
exports.listOrders = async (req, res) => {
  try {
    await sweepStaleCommerceState();

    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 50);
    const page = Math.max(Number(req.query.page) || 1, 1);
    const filter = { buyerId: req.buyer._id };
    if (req.query.status && Order.ORDER_STATUSES.includes(req.query.status)) {
      filter.status = req.query.status;
    }

    const [total, orders] = await Promise.all([
      Order.countDocuments(filter),
      Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    ]);

    res.status(200).json({
      success: true,
      data: orders.map(serializeOrder),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(Math.ceil(total / limit), 1),
        hasMore: page * limit < total,
      },
    });
  } catch (error) {
    console.error('Error listing orders:', error);
    res.status(500).json({ success: false, message: 'Failed to load orders' });
  }
};

/**
 * @route GET /api/buyer/orders/:id
 */
exports.getOrder = async (req, res) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.buyer._id });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    res.status(200).json({ success: true, data: serializeOrder(order) });
  } catch (error) {
    console.error('Error fetching order:', error);
    res.status(500).json({ success: false, message: 'Failed to load order' });
  }
};

/**
 * @route POST /api/buyer/orders/:id/pay
 */
exports.retryPayment = async (req, res) => {
  try {
    await sweepStaleCommerceState();

    const order = await Order.findOne({ _id: req.params.id, buyerId: req.buyer._id });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    if (order.status !== 'pending_payment') {
      return res.status(409).json({
        success: false,
        message: `This order is ${order.status.replace('_', ' ')} and cannot be paid again`,
      });
    }
    if (order.expiresAt && order.expiresAt < new Date()) {
      return res.status(410).json({ success: false, message: 'The payment window for this order has closed' });
    }

    const buyer = await Buyer.findById(req.buyer._id).select('name email phone');

    let gatewayOrderId = order.payment.gatewayOrderId;
    let amountMinor = order.amounts.chargeMinor;
    let currency = order.amounts.currency;

    if (!gatewayOrderId) {
      const created = await razorpay.createGatewayOrder({
        amountUsd: order.amounts.totalUsd,
        receipt: order.orderNumber,
        notes: { orderNumber: order.orderNumber, buyerId: String(buyer._id) },
      });
      gatewayOrderId = created.order.id;
      amountMinor = created.amountMinor;
      currency = created.currency;
      order.payment.gatewayOrderId = gatewayOrderId;
      await order.save();
    }

    res.status(200).json({
      success: true,
      data: {
        keyId: razorpay.getPublicKey(),
        gatewayOrderId,
        amountMinor,
        currency,
        name: buyer.name,
        email: buyer.email,
        contact: order.shippingAddress?.phone || buyer.phone || '',
        orderNumber: order.orderNumber,
        expiresAt: order.expiresAt,
      },
    });
  } catch (error) {
    console.error('Error retrying payment:', error);
    if (error.code === 'PAYMENTS_NOT_CONFIGURED') {
      return res.status(503).json({ success: false, message: error.message, configurationError: true });
    }
    if (error.code === 'AMOUNT_ABOVE_LIMIT') {
      return res.status(400).json({ success: false, message: error.message, amountAboveLimit: true });
    }
    res.status(500).json({ success: false, message: 'Could not restart payment' });
  }
};

/**
 * @desc    Cancel an unpaid order and put the artworks back on sale
 * @route   POST /api/buyer/orders/:id/cancel
 */
exports.cancelOrder = async (req, res) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.buyer._id });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

    if (order.payment.gatewayPaymentId) {
      return res.status(409).json({
        success: false,
        message: 'Payment has already been captured. Raise a return request instead.',
      });
    }
    if (!Order.CANCELLABLE_STATUSES.includes(order.status)) {
      return res.status(409).json({
        success: false,
        message: `An order that is already ${order.status.replace('_', ' ')} cannot be cancelled`,
      });
    }

    await releaseArtworks(order.items.map((item) => item.artworkId), order.buyerId);

    order.status = 'cancelled';
    order.cancelReason = String(req.body.reason || 'Cancelled by buyer').slice(0, 500);
    order.cancelledAt = new Date();
    order.timeline.push({ status: 'cancelled', note: order.cancelReason, by: 'buyer' });
    await order.save();

    await BuyerNotification.notify(order.buyerId, {
      kind: 'order',
      title: `Order ${order.orderNumber} cancelled`,
      body: 'The artworks in this order are back on sale.',
      link: `/profile/orders/${order._id}`,
    });

    res.status(200).json({ success: true, message: 'Order cancelled', data: serializeOrder(order) });
  } catch (error) {
    console.error('Error cancelling order:', error);
    res.status(500).json({ success: false, message: 'Failed to cancel order' });
  }
};

/**
 * @desc    Raise a return inside the 14-day window promised on the product page
 * @route   POST /api/buyer/orders/:id/return
 */
exports.requestReturn = async (req, res) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.buyer._id });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

    if (!Order.RETURNABLE_STATUSES.includes(order.status)) {
      return res.status(409).json({
        success: false,
        message: 'A return can only be raised once the order has been delivered',
      });
    }

    if (!returnWindowOpen(order)) {
      return res.status(409).json({
        success: false,
        message: `The ${RETURN_WINDOW_DAYS}-day return window closed on this order`,
      });
    }

    const reason = String(req.body.reason || '').trim();
    if (reason.length < 10) {
      return res.status(400).json({
        success: false,
        message: `Please describe the reason for your return (at least 10 characters)`,
      });
    }

    order.status = 'return_requested';
    order.returnReason = reason.slice(0, 1000);
    order.returnRequestedAt = new Date();
    order.refund.status = 'requested';
    order.timeline.push({ status: 'return_requested', note: order.returnReason, by: 'buyer' });
    await order.save();

    await BuyerNotification.notify(order.buyerId, {
      kind: 'order',
      title: `Return requested for ${order.orderNumber}`,
      body: 'Our team will review your return request shortly.',
      link: `/profile/orders/${order._id}`,
    });

    res.status(200).json({ success: true, message: 'Return requested', data: serializeOrder(order) });
  } catch (error) {
    console.error('Error requesting return:', error);
    res.status(500).json({ success: false, message: 'Failed to request return' });
  }
};

/**
 * @desc    Print-ready tax invoice
 * @route   GET /api/buyer/orders/:id/invoice
 */
exports.getInvoice = async (req, res) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.buyer._id });
    if (!order) return res.status(404).send('Order not found');

    // An invoice for money that was never taken is not a document worth issuing.
    if (['pending_payment', 'payment_failed', 'cancelled'].includes(order.status)) {
      return res
        .status(409)
        .send('An invoice is available once payment for this order has been completed.');
    }

    const buyer = await Buyer.findById(order.buyerId).select('name email');
    res.status(200).type('html').send(renderInvoiceHtml({ order, buyer }));
  } catch (error) {
    console.error('Error rendering invoice:', error);
    res.status(500).send('Failed to render invoice');
  }
};
