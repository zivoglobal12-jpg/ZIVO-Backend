const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const site = require('../controllers/siteContentController');

// Public storefront reads
router.get('/pages', site.listPublicPages);
router.get('/pages/:slug', site.getPublicPage);
router.get('/articles', site.listPublicArticles);
router.get('/articles/:slug', site.getPublicArticle);
router.post('/newsletter', site.subscribeNewsletter);
router.post('/contact', site.submitContact);

// Admin writes (SELL panel). Static /admin prefix keeps these clear of the
// slug-based public routes above.
router.get('/admin/pages', protect, site.listAdminPages);
router.get('/admin/pages/:slug', protect, site.getAdminPage);
router.put('/admin/pages/:slug', protect, site.upsertPage);
router.delete('/admin/pages/:slug', protect, site.deletePage);

router.get('/admin/articles', protect, site.listAdminArticles);
router.post('/admin/articles', protect, site.createArticle);
router.put('/admin/articles/:id', protect, site.updateArticle);
router.delete('/admin/articles/:id', protect, site.deleteArticle);

router.get('/admin/newsletter', protect, site.listNewsletterSubscribers);
router.get('/admin/contacts', protect, site.listAdminContacts);
router.put('/admin/contacts/:id', protect, site.updateContactStatus);

module.exports = router;
