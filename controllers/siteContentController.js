const SitePage = require('../models/SitePage');
const Article = require('../models/Article');
const NewsletterSubscriber = require('../models/NewsletterSubscriber');
const ContactMessage = require('../models/ContactMessage');
const { storeImage } = require('../utils/cloudinary');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const text = (value, max) => String(value ?? '').trim().slice(0, max);

function slugOf(value) {
  return text(value, 120)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * A slug that arrives in a URL must already be one; coercing '../etc' into 'etc'
 * would let a crafted path address a different page than the caller named.
 */
function slugOfParam(value) {
  const raw = String(value ?? '').trim();
  return /^[a-z0-9-]{1,120}$/.test(raw) ? raw : '';
}

function sanitizeBlocks(input) {
  if (!Array.isArray(input)) return [];
  return input
    .filter((block) => block && typeof block === 'object')
    .slice(0, 60)
    .map((block) => {
      const type = SitePage.BLOCK_TYPES.includes(block.type) ? block.type : 'paragraph';
      const items = Array.isArray(block.items)
        ? block.items
            .filter((item) => item && typeof item === 'object')
            .slice(0, 60)
            .map((item) => ({ label: text(item.label, 400), detail: text(item.detail, 4000) }))
            .filter((item) => item.label || item.detail)
        : [];
      return {
        type,
        heading: text(block.heading, 300),
        body: text(block.body, 8000),
        items,
      };
    })
    .filter((block) => block.heading || block.body || block.items.length);
}

function serializePage(page, { full = true } = {}) {
  return {
    id: String(page._id),
    slug: page.slug,
    title: page.title,
    subtitle: page.subtitle || '',
    intro: page.intro || '',
    metaDescription: page.metaDescription || '',
    published: !!page.published,
    updatedBy: page.updatedBy || '',
    updatedAt: page.updatedAt,
    blocks: full ? page.blocks || [] : [],
  };
}

function serializeArticle(article) {
  return {
    id: String(article._id),
    slug: article.slug,
    title: article.title,
    excerpt: article.excerpt || '',
    body: article.body || '',
    category: article.category || 'Journal',
    coverImageUrl: article.coverImageUrl || '',
    author: article.author || '',
    status: article.status,
    publishedAt: article.publishedAt,
    createdAt: article.createdAt,
    updatedAt: article.updatedAt,
  };
}

function parsePaging(query, fallbackLimit) {
  const limit = Math.min(Math.max(Number(query.limit) || fallbackLimit, 1), 100);
  const page = Math.max(Number(query.page) || 1, 1);
  return { limit, page, skip: (page - 1) * limit };
}

function adminEmail(req) {
  return req.admin?.email || req.admin?.name || 'admin';
}

/* ------------------------------------------------------------------ pages */

/** Public list: only published pages, without their blocks. */
exports.listPublicPages = async (req, res) => {
  try {
    const pages = await SitePage.find({ published: true }).sort({ title: 1 });
    res.json({ success: true, data: pages.map((page) => serializePage(page, { full: false })) });
  } catch (error) {
    console.error('Error listing site pages:', error);
    res.status(500).json({ success: false, message: 'Failed to load site pages' });
  }
};

/**
 * Public read by slug. Drafts are indistinguishable from missing pages here so
 * the storefront never leaks an unpublished rewrite.
 */
exports.getPublicPage = async (req, res) => {
  try {
    const page = await SitePage.findOne({ slug: slugOfParam(req.params.slug), published: true });
    if (!page) return res.status(404).json({ success: false, message: 'Page not found' });
    res.json({ success: true, data: serializePage(page) });
  } catch (error) {
    console.error('Error reading site page:', error);
    res.status(500).json({ success: false, message: 'Failed to load this page' });
  }
};

exports.listAdminPages = async (req, res) => {
  try {
    const pages = await SitePage.find({}).sort({ updatedAt: -1 });
    res.json({ success: true, data: pages.map((page) => serializePage(page)) });
  } catch (error) {
    console.error('Error listing pages for admin:', error);
    res.status(500).json({ success: false, message: 'Failed to load site pages' });
  }
};

exports.getAdminPage = async (req, res) => {
  try {
    const page = await SitePage.findOne({ slug: slugOfParam(req.params.slug) });
    if (!page) return res.status(404).json({ success: false, message: 'Page not found' });
    res.json({ success: true, data: serializePage(page) });
  } catch (error) {
    console.error('Error reading page for admin:', error);
    res.status(500).json({ success: false, message: 'Failed to load this page' });
  }
};

/** Creates or replaces the page at :slug, so the admin editor is one call. */
exports.upsertPage = async (req, res) => {
  try {
    const slug = slugOfParam(req.params.slug);
    if (!slug) return res.status(400).json({ success: false, message: 'A url slug is required' });

    const title = text(req.body.title, 200);
    if (!title) return res.status(400).json({ success: false, message: 'title is required' });

    const page = await SitePage.findOneAndUpdate(
      { slug },
      {
        $set: {
          slug,
          title,
          subtitle: text(req.body.subtitle, 300),
          intro: text(req.body.intro, 2000),
          metaDescription: text(req.body.metaDescription, 300),
          published: req.body.published === undefined ? false : !!req.body.published,
          blocks: sanitizeBlocks(req.body.blocks),
          updatedBy: adminEmail(req),
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
    );

    res.status(200).json({ success: true, message: 'Page saved', data: serializePage(page) });
  } catch (error) {
    console.error('Error saving site page:', error);
    res.status(500).json({ success: false, message: 'Failed to save this page' });
  }
};

exports.deletePage = async (req, res) => {
  try {
    const page = await SitePage.findOneAndDelete({ slug: slugOfParam(req.params.slug) });
    if (!page) return res.status(404).json({ success: false, message: 'Page not found' });
    res.json({ success: true, message: 'Page deleted' });
  } catch (error) {
    console.error('Error deleting site page:', error);
    res.status(500).json({ success: false, message: 'Failed to delete this page' });
  }
};

/* --------------------------------------------------------------- articles */

exports.listPublicArticles = async (req, res) => {
  try {
    const { limit, page, skip } = parsePaging(req.query, 12);
    const filter = { status: 'published' };
    if (text(req.query.category, 60)) filter.category = text(req.query.category, 60);

    const [total, articles] = await Promise.all([
      Article.countDocuments(filter),
      Article.find(filter)
        .select('-body')
        .sort({ publishedAt: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit),
    ]);

    res.json({
      success: true,
      data: articles.map(serializeArticle),
      pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    });
  } catch (error) {
    console.error('Error listing journal articles:', error);
    res.status(500).json({ success: false, message: 'Failed to load journal articles' });
  }
};

exports.getPublicArticle = async (req, res) => {
  try {
    const article = await Article.findOne({ slug: slugOfParam(req.params.slug), status: 'published' });
    if (!article) return res.status(404).json({ success: false, message: 'Article not found' });
    res.json({ success: true, data: serializeArticle(article) });
  } catch (error) {
    console.error('Error reading journal article:', error);
    res.status(500).json({ success: false, message: 'Failed to load this article' });
  }
};

exports.listAdminArticles = async (req, res) => {
  try {
    const { limit, page, skip } = parsePaging(req.query, 25);
    const filter = {};
    if (Article.STATUSES.includes(req.query.status)) filter.status = req.query.status;
    const needle = text(req.query.search, 120);
    if (needle) {
      const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ title: pattern }, { slug: pattern }, { category: pattern }];
    }

    const [total, articles] = await Promise.all([
      Article.countDocuments(filter),
      Article.find(filter).sort({ updatedAt: -1 }).skip(skip).limit(limit),
    ]);

    res.json({
      success: true,
      data: articles.map(serializeArticle),
      categories: await Article.distinct('category'),
      pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    });
  } catch (error) {
    console.error('Error listing articles for admin:', error);
    res.status(500).json({ success: false, message: 'Failed to load articles' });
  }
};

function articlePayload(body, req, { keepBody = true } = {}) {
  const payload = {
    title: text(body.title, 200),
    excerpt: text(body.excerpt, 400),
    category: text(body.category, 60) || 'Journal',
    author: text(body.author, 120) || 'Kalivo Editorial',
    status: Article.STATUSES.includes(body.status) ? body.status : 'draft',
    updatedBy: adminEmail(req),
  };
  if (keepBody) payload.body = text(body.body, 40000);
  return payload;
}

exports.createArticle = async (req, res) => {
  try {
    const title = text(req.body.title, 200);
    if (!title) return res.status(400).json({ success: false, message: 'title is required' });

    const slug = slugOf(req.body.slug) || slugOf(title);
    if (!slug) return res.status(400).json({ success: false, message: 'A url slug could be derived from that title' });
    if (await Article.exists({ slug })) {
      return res.status(409).json({ success: false, message: `An article already lives at /editorial/${slug}` });
    }

    const payload = articlePayload(req.body, req);
    // A picked file arrives as a data URI and is stored on Cloudinary, never in Mongo.
    payload.coverImageUrl = await storeImage(req.body.coverImageUrl, 'journal');
    const article = await Article.create({
      ...payload,
      slug,
      publishedAt: payload.status === 'published' ? new Date() : null,
    });

    res.status(201).json({ success: true, message: 'Article created', data: serializeArticle(article) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('Error creating article:', error);
    res.status(500).json({ success: false, message: 'Failed to create the article' });
  }
};

exports.updateArticle = async (req, res) => {
  try {
    const article = await Article.findById(req.params.id);
    if (!article) return res.status(404).json({ success: false, message: 'Article not found' });

    const title = text(req.body.title, 200);
    if (!title) return res.status(400).json({ success: false, message: 'title is required' });

    const payload = articlePayload(req.body, req);
    // A picked file arrives as a data URI and is stored on Cloudinary, never in Mongo.
    payload.coverImageUrl = await storeImage(req.body.coverImageUrl, 'journal');
    const slug = slugOf(req.body.slug) || slugOf(title);
    if (!slug) return res.status(400).json({ success: false, message: 'A url slug is required' });

    const clash = await Article.findOne({ slug, _id: { $ne: article._id } });
    if (clash) return res.status(409).json({ success: false, message: `Another article already lives at /editorial/${slug}` });

    // Moving draft -> published stamps the date once; republishing keeps it.
    const publishedAt =
      payload.status === 'published' ? article.publishedAt || new Date() : article.publishedAt;

    Object.assign(article, { ...payload, slug, publishedAt });
    await article.save();

    res.json({ success: true, message: 'Article saved', data: serializeArticle(article) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('Error updating article:', error);
    res.status(500).json({ success: false, message: 'Failed to save the article' });
  }
};

exports.deleteArticle = async (req, res) => {
  try {
    const article = await Article.findByIdAndDelete(req.params.id);
    if (!article) return res.status(404).json({ success: false, message: 'Article not found' });
    res.json({ success: true, message: 'Article deleted' });
  } catch (error) {
    console.error('Error deleting article:', error);
    res.status(500).json({ success: false, message: 'Failed to delete the article' });
  }
};

/* ------------------------------------------------------------- newsletter */

exports.subscribeNewsletter = async (req, res) => {
  try {
    const email = text(req.body.email, 200).toLowerCase();
    if (!EMAIL_PATTERN.test(email)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address' });
    }

    const existing = await NewsletterSubscriber.findOne({ email });
    if (existing) {
      return res.json({ success: true, message: 'You are already on the list', data: { alreadySubscribed: true } });
    }

    await NewsletterSubscriber.create({ email, source: text(req.body.source, 60) || 'site-footer' });
    res.status(201).json({ success: true, message: 'Subscribed', data: { alreadySubscribed: false } });
  } catch (error) {
    // A concurrent subscribe on the same address trips the unique index.
    if (error && error.code === 11000) {
      return res.json({ success: true, message: 'You are already on the list', data: { alreadySubscribed: true } });
    }
    console.error('Error subscribing to newsletter:', error);
    res.status(500).json({ success: false, message: 'Could not save that address. Try again.' });
  }
};

exports.listNewsletterSubscribers = async (req, res) => {
  try {
    const { limit, page, skip } = parsePaging(req.query, 50);
    const [total, subscribers] = await Promise.all([
      NewsletterSubscriber.countDocuments({}),
      NewsletterSubscriber.find({}).sort({ createdAt: -1 }).skip(skip).limit(limit),
    ]);
    res.json({
      success: true,
      data: subscribers.map((row) => ({
        id: String(row._id),
        email: row.email,
        source: row.source,
        createdAt: row.createdAt,
      })),
      pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    });
  } catch (error) {
    console.error('Error listing newsletter subscribers:', error);
    res.status(500).json({ success: false, message: 'Failed to load subscribers' });
  }
};

/* ------------------------------------------------------------ contact form */

function serializeContact(message) {
  return {
    id: String(message._id),
    name: message.name,
    email: message.email,
    phone: message.phone || '',
    topic: message.topic || 'General',
    message: message.message,
    status: message.status,
    adminNote: message.adminNote || '',
    handledBy: message.handledBy || '',
    handledAt: message.handledAt,
    createdAt: message.createdAt,
  };
}

exports.submitContact = async (req, res) => {
  try {
    const name = text(req.body.name, 120);
    const email = text(req.body.email, 200).toLowerCase();
    const message = text(req.body.message, 4000);

    if (!name) return res.status(400).json({ success: false, message: 'Please tell us your name' });
    if (!EMAIL_PATTERN.test(email)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address so we can reply' });
    }
    if (message.length < 10) {
      return res.status(400).json({ success: false, message: 'Please add a little more detail to your message' });
    }

    const saved = await ContactMessage.create({
      name,
      email,
      phone: text(req.body.phone, 40),
      topic: text(req.body.topic, 60) || 'General',
      message,
    });

    res.status(201).json({ success: true, message: 'Message received', data: serializeContact(saved) });
  } catch (error) {
    console.error('Error receiving contact message:', error);
    res.status(500).json({ success: false, message: 'Could not send your message. Please try again.' });
  }
};

exports.listAdminContacts = async (req, res) => {
  try {
    const { limit, page, skip } = parsePaging(req.query, 25);
    const filter = {};
    if (ContactMessage.STATUSES.includes(req.query.status)) filter.status = req.query.status;
    const needle = text(req.query.search, 120);
    if (needle) {
      const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: pattern }, { email: pattern }, { topic: pattern }, { message: pattern }];
    }

    const [total, messages] = await Promise.all([
      ContactMessage.countDocuments(filter),
      ContactMessage.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    ]);

    res.json({
      success: true,
      data: messages.map(serializeContact),
      counts: await ContactMessage.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]).then((rows) =>
        rows.reduce((acc, row) => ({ ...acc, [row._id]: row.count }), {})
      ),
      pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    });
  } catch (error) {
    console.error('Error listing contact messages:', error);
    res.status(500).json({ success: false, message: 'Failed to load enquiries' });
  }
};

exports.updateContactStatus = async (req, res) => {
  try {
    const status = text(req.body.status, 20);
    if (!ContactMessage.STATUSES.includes(status)) {
      return res.status(400).json({ success: false, message: `status must be one of ${ContactMessage.STATUSES.join(', ')}` });
    }

    const message = await ContactMessage.findById(req.params.id);
    if (!message) return res.status(404).json({ success: false, message: 'Enquiry not found' });

    message.status = status;
    message.adminNote = text(req.body.note, 1000);
    message.handledBy = adminEmail(req);
    message.handledAt = status === 'new' ? null : new Date();
    await message.save();

    res.json({ success: true, message: 'Enquiry updated', data: serializeContact(message) });
  } catch (error) {
    console.error('Error updating contact message:', error);
    res.status(500).json({ success: false, message: 'Failed to update this enquiry' });
  }
};
