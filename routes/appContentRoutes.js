const express = require('express');
const router = express.Router();
const { getContent, updateContent, updateHelpContact, addFaq, removeFaq, raiseTicket, getTickets, updateTicketStatus, deleteTicket, addNotification, getNotifications, markNotificationRead, markAllNotificationsRead, streamNotifications, deleteNotification } = require('../controllers/appContentController');

// Static explicit endpoints first
router.get('/notifications/stream', streamNotifications);
router.get('/notifications', getNotifications);
router.post('/notifications', addNotification);
router.post('/admin/notifications', addNotification);
router.delete('/notifications/:id', deleteNotification);
router.delete('/admin/notifications/:id', deleteNotification);
router.put('/notifications/read/:id', markNotificationRead);
router.post('/notifications/read-all', markAllNotificationsRead);
router.post('/help/contact', updateHelpContact);
router.post('/admin/help/contact', updateHelpContact);
router.post('/help/faq', addFaq);
router.post('/admin/help/faq', addFaq);
router.delete('/help/faq/:id', removeFaq);
router.delete('/admin/help/faq/:id', removeFaq);
router.post('/help/ticket', raiseTicket);
router.get('/help/tickets', getTickets);
router.put('/help/ticket/:ticketId', updateTicketStatus);
router.delete('/help/ticket/:ticketId', deleteTicket);

// Public & Wildcard endpoints
router.get('/:type', getContent);
router.post('/:type', updateContent);
router.post('/admin/:type', updateContent);

module.exports = router;
