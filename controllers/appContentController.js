const AppContent = require('../models/AppContent');

const DEFAULT_ABOUT = {
  appName: 'ZIVO',
  tagline: 'Institutional Reviewer Portal',
  version: 'Version 2.4.1 • Build 20250127',
  overview: "Zivo is the world's leading institutional platform for art authentication, provenance verification, and curatorial valuation. Trusted by 400+ museum boards and independent reviewer panels across 38 countries since 2019.",
  stats: [
    { value: '400+', label: 'Board Partners' },
    { value: '94K', label: 'Artworks Vetted' },
    { value: '99.4%', label: 'Consensus Accuracy' },
    { value: '38', label: 'Countries Active' }
  ],
  team: [
    { name: 'Dr. Helena Voss', role: 'Chief Curator & Founder', initials: 'HV' },
    { name: 'Prof. Marcus Aldridge', role: 'Head of Spectral Analysis', initials: 'MA' },
    { name: 'Amara El-Sayed', role: 'Lead Provenance Researcher', initials: 'AE' },
    { name: 'Tomás Rivera', role: 'Senior Valuation Technologist', initials: 'TR' },
    { name: 'Yuki Tanaka', role: 'AI & Platform Engineering', initials: 'YT' }
  ],
  legalLinks: [
    { label: 'Terms & Conditions', route: '/terms', icon: 'document-text-outline' },
    { label: 'Privacy Policy', route: '/privacy', icon: 'eye-off-outline' },
    { label: 'Cookie Policy', route: '/terms', icon: 'shield-outline' },
    { label: 'Compliance Charter', route: '/terms', icon: 'ribbon-outline' }
  ]
};

const DEFAULT_HELP = {
  heroTitle: "We're here to help",
  heroSub: "Ziho Reviewer Support — Response within 2 business days",
  contactInfo: {
    email: 'support@ziho.com',
    phone: '+441234567890',
    whatsapp: '441234567890'
  },
  faqs: [
    { id: '1', q: 'How do I submit an authenticity verdict?', a: 'Navigate to the Authenticity Verification page from the dashboard, complete all spectral and physical analysis fields, then tap "Submit Verdict". Your submission is cryptographically signed and logged.' },
    { id: '2', q: 'What happens if my verdict conflicts with another reviewer?', a: 'Conflicting verdicts trigger an automatic arbitration flag. The Curatorial Board will convene a dispute session. You will be notified via the Notifications & Alerts panel.' },
    { id: '3', q: 'Can I edit a submitted report?', a: 'Reports are immutably logged once submitted. If a material error is found, contact the Board Administrator who can initiate a formal correction request with a supporting annotation.' },
    { id: '4', q: 'How do I change my display language?', a: 'Go to More → Appearance & Language → App Language. Select from the available institutional languages.' },
    { id: '5', q: 'My session expired — how do I re-authenticate?', a: 'Sessions expire after 30 minutes of inactivity for security reasons. Simply log in again using your Employee ID and portal password. Biometrics can be enabled for faster re-access.' },
    { id: '6', q: 'How are artworks assigned to me?', a: 'The Ziho AI system auto-assigns artworks based on your specialisation profile, workload, and regional board membership. You can view pending cases on the Dashboard.' },
    { id: '7', q: 'Can I communicate directly with the seller?', a: 'Yes. Use the Artist Direct Channel in More → System Utilities to open a secure, moderated communication thread with the seller. All messages are monitored for compliance.' },
    { id: '8', q: 'How do I report a technical issue?', a: 'Use the Support Ticket form at the bottom of the Help & Support page. Include your Employee ID, device model, and a description of the issue. Expect a response within 2 business days.' }
  ]
};

// GET content (Public for reviewer app / frontend)
exports.getContent = async (req, res) => {
  try {
    const { type } = req.params;
    if (!['about', 'help'].includes(type)) {
      return res.status(400).json({ success: false, message: 'Invalid content type' });
    }

    let doc = await AppContent.findOne({ contentType: type });
    if (!doc) {
      const defaultData = type === 'about' ? DEFAULT_ABOUT : DEFAULT_HELP;
      doc = await AppContent.create({ contentType: type, data: defaultData });
    }

    res.json({ success: true, data: doc.data });
  } catch (error) {
    console.error('Error fetching content:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// UPDATE content (Admin endpoint)
exports.updateContent = async (req, res) => {
  try {
    let { type } = req.params;
    const newData = req.body;

    if (type === 'contact') {
      type = 'help';
      let doc = await AppContent.findOne({ contentType: 'help' });
      let helpData = doc ? doc.data : { ...DEFAULT_HELP };
      helpData.contact = newData;
      helpData.contactInfo = {
        email: newData.email || helpData.contactInfo?.email,
        phone: newData.phone || helpData.contactInfo?.phone,
        whatsapp: (newData.phone || '').replace(/[^0-9]/g, '') || helpData.contactInfo?.whatsapp,
      };

      doc = await AppContent.findOneAndUpdate(
        { contentType: 'help' },
        { data: helpData },
        { new: true, upsert: true }
      );
      return res.json({ success: true, message: 'Contact info updated successfully', data: doc.data });
    }

    if (!['about', 'help'].includes(type)) {
      return res.status(400).json({ success: false, message: 'Invalid content type' });
    }

    let existingDoc = await AppContent.findOne({ contentType: type });
    let mergedData = newData;
    if (existingDoc && existingDoc.data) {
      mergedData = { ...existingDoc.data, ...newData };
    }

    let doc = await AppContent.findOneAndUpdate(
      { contentType: type },
      { data: mergedData },
      { new: true, upsert: true }
    );

    res.json({ success: true, message: `${type} content updated successfully`, data: doc.data });
  } catch (error) {
    console.error('Error updating content:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// ADD FAQ item (Admin helper)
exports.addFaq = async (req, res) => {
  try {
    const { q, a, target } = req.body;
    if (!q || !a) {
      return res.status(400).json({ success: false, message: 'Question and answer required' });
    }

    let doc = await AppContent.findOne({ contentType: 'help' });
    let helpData = doc ? doc.data : { ...DEFAULT_HELP };

    const newFaq = {
      id: Date.now().toString(),
      q,
      a,
      target: target || 'all', // 'seller', 'reviewer', or 'all'
    };

    helpData.faqs = helpData.faqs || [];
    helpData.faqs.push(newFaq);

    doc = await AppContent.findOneAndUpdate(
      { contentType: 'help' },
      { data: helpData },
      { new: true, upsert: true }
    );

    res.json({ success: true, message: 'FAQ added successfully', data: doc.data });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// UPDATE Help Contact Info
exports.updateHelpContact = async (req, res) => {
  try {
    const newData = req.body;
    let doc = await AppContent.findOne({ contentType: 'help' });
    let helpData = doc ? doc.data : { ...DEFAULT_HELP };

    const rawWhatsapp = newData.whatsapp || newData.phone || '';
    const cleanWhatsapp = rawWhatsapp.replace(/[^0-9]/g, '');

    helpData.contact = {
      ...helpData.contact,
      ...newData,
      whatsapp: cleanWhatsapp || helpData.contact?.whatsapp || '',
    };
    helpData.contactInfo = {
      email: newData.email || helpData.contactInfo?.email || 'support@zivoart.com',
      phone: newData.phone || helpData.contactInfo?.phone || '+91 9800000000',
      whatsapp: cleanWhatsapp || helpData.contactInfo?.whatsapp || '',
    };

    doc = await AppContent.findOneAndUpdate(
      { contentType: 'help' },
      { data: helpData },
      { new: true, upsert: true }
    );
    res.json({ success: true, message: 'Contact info updated successfully', data: doc.data });
  } catch (error) {
    console.error('Error updating contact info:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// REMOVE FAQ item (Admin helper)
exports.removeFaq = async (req, res) => {
  try {
    const { id } = req.params;
    let doc = await AppContent.findOne({ contentType: 'help' });
    if (!doc) return res.status(404).json({ success: false, message: 'Content not found' });

    let helpData = doc.data;
    helpData.faqs = (helpData.faqs || []).filter(item => item.id !== id && item._id !== id);

    doc = await AppContent.findOneAndUpdate(
      { contentType: 'help' },
      { data: helpData },
      { new: true }
    );

    res.json({ success: true, message: 'FAQ removed successfully', data: doc.data });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// RAISE SUPPORT TICKET (From Mobile Apps: Seller & Reviewer)
exports.raiseTicket = async (req, res) => {
  try {
    const { reviewer, seller, name, email, role, avatar, employeeId, subject, issue, message, priority } = req.body;
    let doc = await AppContent.findOne({ contentType: 'help' });
    let helpData = doc ? doc.data : { ...DEFAULT_HELP };

    // Determine Ticket Creator Metadata (Seller or Reviewer)
    const ticketRole = (role || seller?.role || reviewer?.role || (reviewer ? 'reviewer' : 'seller')).toLowerCase();
    const isSeller = ticketRole.includes('seller');

    const senderName = name || seller?.name || reviewer?.name || (isSeller ? 'Seller User' : 'Reviewer User');
    const senderEmail = email || seller?.email || reviewer?.email || (isSeller ? 'seller@kalivo.com' : 'reviewer@zivo.com');
    const senderAvatar = avatar || seller?.avatar || seller?.avatarUrl || reviewer?.avatar || reviewer?.avatarUrl || '';
    const senderCode = employeeId || reviewer?.employeeId || seller?.sellerId || (isSeller ? 'SELLER' : 'REV');
    const ticketSubject = subject || issue || message || 'Support Inquiry';

    const newTicket = {
      id: 'TICK-' + Math.floor(1000 + Math.random() * 9000),
      ticketId: 'TICK-' + Math.floor(1000 + Math.random() * 9000),
      role: isSeller ? 'Seller' : 'Reviewer',
      senderType: isSeller ? 'Seller' : 'Reviewer',
      userName: senderName,
      userEmail: senderEmail,
      userAvatar: senderAvatar,
      employeeId: senderCode,
      reviewerName: senderName,
      reviewerEmail: senderEmail,
      reviewerRole: isSeller ? 'Seller / Artist' : 'Reviewer / Authenticator',
      reviewerAvatar: senderAvatar,
      issue: ticketSubject,
      subject: ticketSubject,
      message: message || issue || ticketSubject,
      status: 'open',
      priority: priority || 'high',
      createdAt: new Date().toISOString(),
      date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    };

    helpData.tickets = helpData.tickets || [];
    helpData.tickets.unshift(newTicket);

    doc = await AppContent.findOneAndUpdate(
      { contentType: 'help' },
      { data: helpData },
      { new: true, upsert: true }
    );

    res.json({ success: true, message: 'Ticket submitted successfully', ticket: newTicket });
  } catch (error) {
    console.error('Error raising ticket:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET TICKETS (For Admin Panel Support Desk)
exports.getTickets = async (req, res) => {
  try {
    let doc = await AppContent.findOne({ contentType: 'help' });
    let tickets = (doc && doc.data && doc.data.tickets) ? doc.data.tickets : [];
    res.json({ success: true, count: tickets.length, data: tickets });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// UPDATE TICKET STATUS / REPLY (Admin)
exports.updateTicketStatus = async (req, res) => {
  try {
    const { ticketId } = req.params;
    const { status, replyText } = req.body;

    let doc = await AppContent.findOne({ contentType: 'help' });
    if (!doc || !doc.data || !doc.data.tickets) {
      return res.status(404).json({ success: false, message: 'No tickets found' });
    }

    let tickets = doc.data.tickets;
    const index = tickets.findIndex(t => t.id === ticketId || t.ticketId === ticketId);
    if (index === -1) {
      return res.status(404).json({ success: false, message: 'Ticket not found' });
    }

    if (status) tickets[index].status = status;
    if (replyText) {
      tickets[index].messages = tickets[index].messages || [];
      tickets[index].messages.push({
        id: 'm-' + Date.now(),
        sender: 'admin',
        text: replyText,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      });
    }

    doc = await AppContent.findOneAndUpdate(
      { contentType: 'help' },
      { 'data.tickets': tickets },
      { new: true }
    );

    res.json({ success: true, message: 'Ticket updated successfully', ticket: tickets[index] });
  } catch (error) {
    console.error('Error updating ticket status:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// DELETE TICKET (Admin)
exports.deleteTicket = async (req, res) => {
  try {
    const { ticketId } = req.params;

    let doc = await AppContent.findOne({ contentType: 'help' });
    if (!doc || !doc.data || !doc.data.tickets) {
      return res.status(404).json({ success: false, message: 'No tickets found' });
    }

    let tickets = doc.data.tickets.filter(t => t.id !== ticketId && t.ticketId !== ticketId);

    doc = await AppContent.findOneAndUpdate(
      { contentType: 'help' },
      { 'data.tickets': tickets },
      { new: true }
    );

    res.json({ success: true, message: 'Ticket deleted successfully' });
  } catch (error) {
    console.error('Error deleting ticket:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// ADD BROADCAST NOTIFICATION (Admin)
exports.addNotification = async (req, res) => {
  try {
    const { title, message, target, type } = req.body;
    if (!title || !message) {
      return res.status(400).json({ success: false, message: 'Title and message required' });
    }

    let doc = await AppContent.findOne({ contentType: 'notifications' });
    let notifData = doc ? doc.data : { notifications: [] };
    if (!Array.isArray(notifData.notifications)) {
      notifData.notifications = [];
    }

    const newNotif = {
      id: 'n-' + Date.now(),
      title,
      message,
      target: target || 'all', // 'seller', 'reviewer', or 'all'
      type: type || 'system',
      category: type || 'system',
      read: false,
      date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
      timeAgo: 'Just now',
      createdAt: new Date().toISOString()
    };

    notifData.notifications.unshift(newNotif);

    doc = await AppContent.findOneAndUpdate(
      { contentType: 'notifications' },
      { data: notifData },
      { new: true, upsert: true }
    );

    // Push real-time notification to all connected SSE clients (0ms delay, no HTTP polling)
    broadcastSseNotification(newNotif);

    res.json({ success: true, message: 'Broadcast notification dispatched successfully', notification: newNotif, data: notifData.notifications });
  } catch (error) {
    console.error('Error dispatching notification:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// Helper for human-readable relative time string
function getRelativeTime(createdAt, fallbackDate, fallbackTimeAgo) {
  if (!createdAt) {
    if (fallbackTimeAgo && fallbackTimeAgo !== 'Just now') return fallbackTimeAgo;
    if (fallbackDate) return fallbackDate;
    return 'Just now';
  }
  const dateObj = new Date(createdAt);
  if (isNaN(dateObj.getTime())) return fallbackTimeAgo || fallbackDate || 'Just now';

  const diffMs = Date.now() - dateObj.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffSec < 60) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHour < 24) return `${diffHour}h ago`;
  if (diffDay < 7) return `${diffDay}d ago`;
  return dateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// GET NOTIFICATIONS (Filtered by Target Role & dynamic relative time)
exports.getNotifications = async (req, res) => {
  try {
    const { target } = req.query; // 'seller', 'reviewer', or empty for admin
    let doc = await AppContent.findOne({ contentType: 'notifications' });
    let notifs = (doc && doc.data && Array.isArray(doc.data.notifications)) ? doc.data.notifications : [];

    if (target) {
      const tgt = target.toLowerCase();
      notifs = notifs.filter(n => {
        const itemTarget = (n.target || 'all').toLowerCase();
        return itemTarget === 'all' || itemTarget === tgt || itemTarget.includes(tgt);
      });
    }

    // Map dynamic relative time
    const formatted = notifs.map(n => ({
      ...n,
      timeAgo: getRelativeTime(n.createdAt, n.date, n.timeAgo),
    }));

    res.json({ success: true, count: formatted.length, data: formatted });
  } catch (error) {
    console.error('Error fetching notifications:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// MARK SINGLE NOTIFICATION AS READ
exports.markNotificationRead = async (req, res) => {
  try {
    const { id } = req.params;
    let doc = await AppContent.findOne({ contentType: 'notifications' });
    if (!doc || !doc.data || !Array.isArray(doc.data.notifications)) {
      return res.status(404).json({ success: false, message: 'Notifications not found' });
    }

    let notifs = doc.data.notifications;
    const index = notifs.findIndex(n => n.id === id);
    if (index !== -1) {
      notifs[index].read = true;
      doc = await AppContent.findOneAndUpdate(
        { contentType: 'notifications' },
        { 'data.notifications': notifs },
        { new: true }
      );
    }
    res.json({ success: true, message: 'Notification marked as read' });
  } catch (error) {
    console.error('Error marking notification read:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// MARK ALL NOTIFICATIONS AS READ
exports.markAllNotificationsRead = async (req, res) => {
  try {
    const { target } = req.body;
    let doc = await AppContent.findOne({ contentType: 'notifications' });
    if (!doc || !doc.data || !Array.isArray(doc.data.notifications)) {
      return res.json({ success: true, message: 'No notifications to mark' });
    }

    let notifs = doc.data.notifications;
    const tgt = target ? target.toLowerCase() : null;

    notifs = notifs.map(n => {
      if (!tgt) return { ...n, read: true };
      const itemTarget = (n.target || 'all').toLowerCase();
      if (itemTarget === 'all' || itemTarget === tgt || itemTarget.includes(tgt)) {
        return { ...n, read: true };
      }
      return n;
    });

    doc = await AppContent.findOneAndUpdate(
      { contentType: 'notifications' },
      { 'data.notifications': notifs },
      { new: true }
    );

    res.json({ success: true, message: 'All notifications marked as read' });
  } catch (error) {
    console.error('Error marking all notifications read:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// DELETE NOTIFICATION (Admin)
exports.deleteNotification = async (req, res) => {
  try {
    const { id } = req.params;
    let doc = await AppContent.findOne({ contentType: 'notifications' });
    if (!doc || !doc.data || !Array.isArray(doc.data.notifications)) {
      return res.status(404).json({ success: false, message: 'Notifications list not found' });
    }

    let notifs = doc.data.notifications.filter(n => n.id !== id);

    doc = await AppContent.findOneAndUpdate(
      { contentType: 'notifications' },
      { 'data.notifications': notifs },
      { new: true }
    );

    res.json({ success: true, message: 'Notification deleted successfully', data: notifs });
  } catch (error) {
    console.error('Error deleting notification:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// SSE Clients registry
let sseClients = [];

// SSE STREAM ENDPOINT (Zero HTTP polling, native Server-Sent Events push)
exports.streamNotifications = (req, res) => {
  const target = (req.query.target || 'all').toLowerCase();

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders && res.flushHeaders();

  const clientId = Date.now() + '-' + Math.random();
  const newClient = { id: clientId, target, res };
  sseClients.push(newClient);

  // Send immediate initial ping
  res.write(`data: ${JSON.stringify({ type: 'CONNECTED', clientId })}\n\n`);

  req.on('close', () => {
    sseClients = sseClients.filter(c => c.id !== clientId);
  });
};

// Helper to push broadcast to all active SSE clients
function broadcastSseNotification(newNotif) {
  const payload = JSON.stringify({ type: 'NOTIFICATION', data: newNotif });
  sseClients.forEach(client => {
    const itemTarget = (newNotif.target || 'all').toLowerCase();
    if (client.target === 'all' || itemTarget === 'all' || client.target === itemTarget || itemTarget.includes(client.target)) {
      client.res.write(`data: ${payload}\n\n`);
    }
  });
}
