const express = require('express');
const { protect, requireSuperadmin } = require('../middleware/authMiddleware');
const delivery = require('../controllers/deliveryAdminController');
const verification = require('../controllers/productVerificationController');
const withdrawals = require('../controllers/withdrawalAdminController');

/**
 * Admin operations that move artworks and money. Main admin only: the buyer
 * sub-admin is already kept out by `protect`, and requireSuperadmin makes it
 * explicit.
 */

const deliveryRouter = express.Router();
deliveryRouter.use(protect, requireSuperadmin);
deliveryRouter.get('/summary', delivery.getSummary);
deliveryRouter.get('/eligible-sellers', delivery.listEligibleSellers);
deliveryRouter.get('/eligible-artworks', delivery.listEligibleArtworks);
deliveryRouter.get('/people', delivery.listPeople);
deliveryRouter.post('/people', delivery.createPerson);
deliveryRouter.put('/people/:id', delivery.updatePerson);
deliveryRouter.get('/tasks', delivery.listTasks);
deliveryRouter.post('/tasks', delivery.createTask);
deliveryRouter.get('/tasks/:id', delivery.getTask);
deliveryRouter.post('/tasks/:id/assign', delivery.assignTask);
deliveryRouter.post('/tasks/:id/cancel', delivery.cancelTask);

const verificationRouter = express.Router();
verificationRouter.use(protect, requireSuperadmin);
verificationRouter.get('/summary', verification.getSummary);
verificationRouter.get('/', verification.listReviews);
verificationRouter.get('/:id', verification.getReview);
verificationRouter.put('/:id/inspection', verification.saveInspection);
verificationRouter.post('/:id/approve', verification.approve);
verificationRouter.post('/:id/reject', verification.reject);

const withdrawalRouter = express.Router();
withdrawalRouter.use(protect, requireSuperadmin);
withdrawalRouter.get('/summary', withdrawals.getSummary);
withdrawalRouter.get('/', withdrawals.listRequests);
withdrawalRouter.get('/:id', withdrawals.getRequest);
withdrawalRouter.post('/:id/bank-details', withdrawals.revealBank);
withdrawalRouter.post('/:id/:action', withdrawals.act);

module.exports = { deliveryRouter, verificationRouter, withdrawalRouter };
