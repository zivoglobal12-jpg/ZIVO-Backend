const BuyerNotification = require('../models/BuyerNotification');

function serialize(notification) {
  return {
    id: String(notification._id),
    kind: notification.kind,
    title: notification.title,
    body: notification.body,
    link: notification.link,
    read: notification.read,
    createdAt: notification.createdAt,
  };
}

/**
 * @desc    Notification feed. Polled from the account page rather than pushed:
 *          the existing SSE stream keeps its client list in module state, which
 *          does not survive a serverless invocation and is unreachable from the
 *          mobile apps anyway.
 * @route   GET /api/buyer/notifications
 * @access  Private (buyer)
 */
exports.listNotifications = async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
    const filter = { buyerId: req.buyer._id };
    if (req.query.unread === 'true') filter.read = false;

    const [notifications, unreadCount] = await Promise.all([
      BuyerNotification.find(filter).sort({ createdAt: -1 }).limit(limit),
      BuyerNotification.countDocuments({ buyerId: req.buyer._id, read: false }),
    ]);

    res.status(200).json({
      success: true,
      data: notifications.map(serialize),
      unreadCount,
    });
  } catch (error) {
    console.error('Error listing notifications:', error);
    res.status(500).json({ success: false, message: 'Failed to load notifications' });
  }
};

/**
 * @route GET /api/buyer/notifications/unread-count
 */
exports.unreadCount = async (req, res) => {
  try {
    const count = await BuyerNotification.countDocuments({ buyerId: req.buyer._id, read: false });
    res.status(200).json({ success: true, data: { count } });
  } catch (error) {
    console.error('Error counting notifications:', error);
    res.status(500).json({ success: false, message: 'Failed to load notification count' });
  }
};

/**
 * @route POST /api/buyer/notifications/:id/read
 */
exports.markRead = async (req, res) => {
  try {
    const notification = await BuyerNotification.findOneAndUpdate(
      { _id: req.params.id, buyerId: req.buyer._id },
      { $set: { read: true, readAt: new Date() } },
      { new: true }
    );
    if (!notification) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }
    res.status(200).json({ success: true, data: serialize(notification) });
  } catch (error) {
    console.error('Error marking notification read:', error);
    res.status(500).json({ success: false, message: 'Failed to update notification' });
  }
};

/**
 * @route POST /api/buyer/notifications/read-all
 */
exports.markAllRead = async (req, res) => {
  try {
    await BuyerNotification.updateMany(
      { buyerId: req.buyer._id, read: false },
      { $set: { read: true, readAt: new Date() } }
    );
    res.status(200).json({ success: true, message: 'All notifications marked as read', data: { unreadCount: 0 } });
  } catch (error) {
    console.error('Error marking notifications read:', error);
    res.status(500).json({ success: false, message: 'Failed to update notifications' });
  }
};
