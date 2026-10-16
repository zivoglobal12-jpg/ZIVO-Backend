const express = require('express');
const { protectDelivery } = require('../middleware/authMiddleware');
const courier = require('../controllers/deliveryController');

/** The courier API (mock provider). Login exists only when DELIVERY_MOCK_ENABLED=true. */
const router = express.Router();

router.get('/mock/status', courier.mockStatus);
router.get('/mock/people', courier.listMockPeople);
router.post('/mock/login', courier.mockLogin);

router.use(protectDelivery);
router.get('/me', courier.me);
router.get('/tasks', courier.listTasks);
router.get('/tasks/:id', courier.getTask);
router.post('/tasks/:id/accept', courier.accept);
router.post('/tasks/:id/arrived', courier.arrived);
router.post('/tasks/:id/proof', courier.addProof);
router.post('/tasks/:id/pickup', courier.confirmPickup);
router.post('/tasks/:id/delivered', courier.delivered);
// "Complete" closes the courier's part, which is delivery to the review location.
router.post('/tasks/:id/complete', courier.delivered);

module.exports = router;
