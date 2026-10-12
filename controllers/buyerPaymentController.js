const Buyer = require('../models/Buyer');
const Order = require('../models/Order');
const Payment = require('../models/Payment');
const BuyerNotification = require('../models/BuyerNotification');
const razorpay = require('../utils/razorpay');
const { sendMail, escapeHtml } = require('../utils/mailer');
const { markArtworksSold, releaseArtworks } = require('../utils/reservation');

const PAID_STATUSES = ['confirmed', 'processing', 'packed', 'shipped', 'delivered', 'completed'];

/**
 * @desc    Confirm a checkout payment by verifying its signature server-side.
 *          The client never gets to declare that it paid: capture only happens
 *          if HMAC-SHA256 over `${gatewayOrderId}|${gatewayPaymentId}` matches
 *          with the API secret, which only the server holds.
 * @route   POST /api/buyer/payments/verify
 * @access  Private (buyer)
 */
exports.verifyPayment = async (req, res) => {
  const { orderId, gatewayOrderId, gatewayPaymentId, signature } = req.body;

  try {
    if (!orderId || !gatewayOrderId || !gatewayPaymentId || !signature) {
      return res.status(400).json({
        success: false,
        message: 'orderId, razorpay_order_id, razorpay_payment_id and razorpay_signature are all required',
      });
    }

    const order = await Order.findOne({ _id: orderId, buyerId: req.buyer._id });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

    // Idempotent: the browser can post the same confirmation twice (retry, back
    // button, double click) and the second call must not re-sell the artwork.
    if (order.payment.gatewayPaymentId === gatewayPaymentId && PAID_STATUSES.includes(order.status)) {
      return res.status(200).json({
        success: true,
        message: 'Payment already confirmed',
        data: { status: order.status, orderNumber: order.orderNumber },
      });
    }

    if (order.status !== 'pending_payment') {
      return res.status(409).json({
        success: false,
        message: `This order is ${order.status.replace('_', ' ')} and can no longer be paid`,
      });
    }

    if (order.payment.gatewayOrderId !== gatewayOrderId) {
      return res.status(400).json({ success: false, message: 'Payment reference does not match this order' });
    }

    let valid = false;
    try {
      valid = razorpay.verifyCheckoutSignature({ orderId: gatewayOrderId, paymentId: gatewayPaymentId, signature });
    } catch (error) {
      if (error.code === 'PAYMENTS_NOT_CONFIGURED') {
        return res.status(503).json({ success: false, message: error.message, configurationError: true });
      }
      throw error;
    }

    if (!valid) {
      console.warn(
        `[payment] Rejected signature for order ${order.orderNumber} ` +
          `(gateway order ${gatewayOrderId}, payment ${gatewayPaymentId})`
      );
      return res.status(400).json({ success: false, message: 'Payment signature verification failed' });
    }

    const payment = await Payment.findOne({ orderId: order._id, gatewayOrderId });
    if (!payment) {
      return res.status(409).json({ success: false, message: 'No pending payment record for this order' });
    }

    order.payment.gatewayPaymentId = gatewayPaymentId;
    order.payment.gatewaySignature = signature;
    order.payment.paidAt = new Date();

    payment.gatewayPaymentId = gatewayPaymentId;
    payment.gatewaySignature = signature;
    payment.status = 'captured';
    payment.capturedAt = new Date();
    payment.events.push({ event: 'checkout.signature_verified', payload: { gatewayOrderId, gatewayPaymentId } });

    const artworkIds = order.items.map((item) => item.artworkId);
    await markArtworksSold(artworkIds, order.buyerId);

    order.status = 'confirmed';
    order.expiresAt = null;
    order.timeline.push({ status: 'confirmed', note: 'Payment captured and verified', by: 'system' });

    await Promise.all([order.save(), payment.save()]);

    if (payment.amountMinor !== order.amounts.chargeMinor) {
      // Never expected to happen, but if the gateway confirms a different amount
      // than the order was priced at, that is a reconciliation issue for a human.
      console.error(
        `[payment] Amount mismatch on ${order.orderNumber}: ` +
          `expected ${order.amounts.chargeMinor}, payment record ${payment.amountMinor}`
      );
    }

    const buyer = await Buyer.findById(order.buyerId).select('name email');
    await BuyerNotification.notify(order.buyerId, {
      kind: 'payment',
      title: `Payment received for ${order.orderNumber}`,
      body: 'Your purchase is confirmed. Track it from your orders page.',
      link: `/profile/orders/${order._id}`,
    });
    await sendMail({
      to: buyer?.email,
      subject: `Kalivo ${order.orderNumber} — payment confirmed`,
      title: 'Thank you for your purchase',
      html:
        `<p>Dear ${escapeHtml(buyer?.name || 'Customer')},</p>` +
        `<p>We have received payment for order <strong>${escapeHtml(order.orderNumber)}</strong> ` +
        `totalling <strong>$${Number(order.amounts.totalUsd).toFixed(2)}</strong>.</p>` +
        `<p>${order.items.length === 1 ? 'Your artwork' : 'Your artworks'} will be packed and dispatched ` +
        'with fully insured fine-art logistics. You will receive the tracking reference as soon as it ships.</p>' +
        `<p>Payment reference: ${escapeHtml(gatewayPaymentId)}</p>`,
    });

    res.status(200).json({
      success: true,
      message: 'Payment verified',
      data: { status: order.status, orderNumber: order.orderNumber, orderId: String(order._id) },
    });
  } catch (error) {
    console.error('Error verifying payment:', error);
    res.status(500).json({ success: false, message: 'Failed to confirm payment' });
  }
};

/**
 * @desc    Reconcile an order the buyer never finished paying for.
 *          A payment the gateway reports as failed must not leave the pieces held.
 * @route   POST /api/buyer/payments/failed
 * @access  Private (buyer)
 */
exports.reportFailure = async (req, res) => {
  try {
    const { orderId, reason } = req.body;
    if (!orderId) return res.status(400).json({ success: false, message: 'orderId is required' });

    const order = await Order.findOne({ _id: orderId, buyerId: req.buyer._id });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    if (order.status !== 'pending_payment') {
      return res.status(200).json({ success: true, data: { status: order.status } });
    }

    const payment = await Payment.findOne({ orderId: order._id });
    if (payment) {
      payment.status = 'failed';
      payment.failureReason = String(reason || 'Reported by checkout handler').slice(0, 300);
      await payment.save();
    }

    await releaseArtworks(order.items.map((item) => item.artworkId), order.buyerId);
    order.status = 'payment_failed';
    order.timeline.push({ status: 'payment_failed', note: payment?.failureReason || 'Payment failed', by: 'buyer' });
    await order.save();

    res.status(200).json({ success: true, data: { status: order.status } });
  } catch (error) {
    console.error('Error recording payment failure:', error);
    res.status(500).json({ success: false, message: 'Failed to record payment failure' });
  }
};

/**
 * @desc    Razorpay webhook. Mounted with express.raw() ahead of the JSON body
 *          parser so the signature is computed over the exact bytes Razorpay
 *          signed — re-serialised JSON never matches.
 * @route   POST /api/webhooks/razorpay
 * @access  Public (signature-authenticated)
 */
exports.handleWebhook = async (req, res) => {
  const signature = req.headers['x-razorpay-signature'];
  const rawBody = Buffer.isBuffer(req.body)
    ? req.body
    : Buffer.isBuffer(req.rawBody)
      ? req.rawBody
      : null;

  try {
    let valid = false;
    try {
      valid = razorpay.verifyWebhookSignature(rawBody, signature);
    } catch (error) {
      if (error.code === 'PAYMENTS_NOT_CONFIGURED') {
        console.error('[webhook]', error.message);
        return res.status(503).json({ success: false, message: 'Webhook secret is not configured' });
      }
      if (error.code === 'WEBHOOK_BODY_NOT_RAW') {
        // Our routing is at fault, not the sender, so answer 5xx and let Razorpay
        // retry after the raw-body parser is fixed instead of burning the event.
        console.error(
          '[webhook] A body parser ran before express.raw() and consumed the bytes. ' +
            'The webhook route must be mounted above express.json() in server.js.'
        );
        return res.status(500).json({ success: false, message: 'Webhook body was not received as raw bytes' });
      }
      throw error;
    }

    if (!valid) {
      console.warn('[webhook] Rejected: signature did not match the raw request body');
      return res.status(400).json({ success: false, message: 'Invalid webhook signature' });
    }

    // Parse only after the signature over these exact bytes has been accepted.
    const event = JSON.parse(rawBody.toString('utf8'));

    const entity = event?.payload?.payment?.entity || event?.payload?.refund?.entity;
    const gatewayOrderId = event?.payload?.payment?.entity?.order_id || entity?.order_id;

    const payment = gatewayOrderId
      ? await Payment.findOne({ gatewayOrderId })
      : entity?._id
        ? await Payment.findOne({ gatewayPaymentId: entity._id })
        : null;

    if (!payment) {
      // Acknowledge so Razorpay stops retrying an event we cannot map, but record
      // it: an unmappable event is a reconciliation gap worth seeing in the logs.
      console.warn(`[webhook] No payment record for event ${event.event} / order ${gatewayOrderId}`);
      return res.status(200).json({ success: true, ignored: true });
    }

    const order = await Order.findById(payment.orderId);
    if (!order) {
      console.warn(`[webhook] Payment ${payment._id} has no order`);
      return res.status(200).json({ success: true, ignored: true });
    }

    payment.events.push({ event: event.event, at: new Date(), payload: event.payload });

    switch (event.event) {
      case 'payment.captured': {
        if (!PAID_STATUSES.includes(order.status)) {
          payment.gatewayPaymentId = entity._id;
          payment.status = 'captured';
          payment.method = entity.method || payment.method;
          payment.capturedAt = entity.created_at ? new Date(entity.created_at * 1000) : new Date();
          order.payment.gatewayPaymentId = order.payment.gatewayPaymentId || entity._id;
          order.payment.paidAt = order.payment.paidAt || payment.capturedAt;
          await markArtworksSold(order.items.map((item) => item.artworkId), order.buyerId);
          order.status = 'confirmed';
          order.expiresAt = null;
          order.timeline.push({ status: 'confirmed', note: 'Confirmed by Razorpay webhook', by: 'system' });
          await order.save();
        }
        break;
      }
      case 'payment.failed': {
        if (order.status === 'pending_payment') {
          payment.status = 'failed';
          payment.failureReason = entity.error_description || entity.error_reason || 'Payment failed';
          await releaseArtworks(order.items.map((item) => item.artworkId), order.buyerId);
          order.status = 'payment_failed';
          order.timeline.push({ status: 'payment_failed', note: payment.failureReason, by: 'system' });
          await order.save();
        }
        break;
      }
      case 'refund.processed': {
        payment.status = entity.amount < order.amounts.chargeMinor ? 'partially_refunded' : 'refunded';
        payment.gatewayRefundId = entity.id;
        payment.refundedAt = new Date();
        order.refund.status = 'refunded';
        order.refund.gatewayRefundId = entity.id;
        order.refund.amountMinor = entity.amount;
        order.refund.at = new Date();
        if (order.status !== 'refunded') {
          order.status = 'refunded';
          order.timeline.push({ status: 'refunded', note: 'Refund processed by Razorpay', by: 'system' });
          await releaseArtworks(order.items.map((item) => item.artworkId), order.buyerId);
        }
        await order.save();
        break;
      }
      case 'refund.failed': {
        order.refund.status = 'failed';
        order.refund.reason = entity.reason || 'Refund failed at the gateway';
        order.timeline.push({ status: order.status, note: order.refund.reason, by: 'system' });
        await order.save();
        break;
      }
      default:
        break;
    }

    await payment.save();

    await BuyerNotification.notify(payment.buyerId, {
      kind: event.event.startsWith('refund') ? 'payment' : 'order',
      title: `Update on ${order.orderNumber}: ${event.event.replace(/[._]/g, ' ')}`,
      body: 'Your order record has been updated.',
      link: `/profile/orders/${order._id}`,
    });

    res.status(200).json({ success: true, handled: event.event });
  } catch (error) {
    console.error('[webhook] processing failed:', error);
    // 500 asks Razorpay to retry, which is correct for a transient failure.
    res.status(500).json({ success: false, message: 'Webhook processing failed' });
  }
};

/**
 * @route GET /api/buyer/payments/order/:orderId
 */
exports.getPaymentForOrder = async (req, res) => {
  try {
    const order = await Order.findOne({ _id: req.params.orderId, buyerId: req.buyer._id });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

    const payment = await Payment.findOne({ orderId: order._id }).select(
      'status gateway gatewayOrderId gatewayPaymentId amountMinor currency amountUsd fxRate method capturedAt failureReason'
    );

    res.status(200).json({
      success: true,
      data: {
        orderStatus: order.status,
        amountUsd: order.amounts.totalUsd,
        chargeMinor: order.amounts.chargeMinor,
        currency: order.amounts.currency,
        payment: payment
          ? {
              status: payment.status,
              gatewayPaymentId: payment.gatewayPaymentId,
              method: payment.method,
              capturedAt: payment.capturedAt,
              failureReason: payment.failureReason,
            }
          : null,
      },
    });
  } catch (error) {
    console.error('Error fetching payment:', error);
    res.status(500).json({ success: false, message: 'Failed to load payment' });
  }
};
