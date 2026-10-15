const StorefrontContent = require('../models/StorefrontContent');
const DEFAULTS = require('../utils/storefrontDefaults');
const { storeImage } = require('../utils/cloudinary');

/**
 * Storefront copy and imagery.
 *  Public:  GET  /api/buyer/storefront          (merged into the storefront payload)
 *  Admin:   GET  /api/admin/buyer/content
 *           PUT  /api/admin/buyer/content/:section
 *           POST /api/admin/buyer/uploads        (any admin image → Cloudinary)
 */

const SECTIONS = Object.keys(DEFAULTS);

// ------------------------------------------------------------ sanitisers ---

function str(value, max = 300) {
  return String(value ?? '').trim().slice(0, max);
}

/** Internal paths and absolute https links only; anything else is dropped. */
function href(value) {
  const v = str(value, 500);
  if (v.startsWith('/') && !v.startsWith('//')) return v;
  if (/^https?:\/\//i.test(v)) return v;
  return '';
}

function list(value, map, max = 20) {
  return Array.isArray(value) ? value.slice(0, max).map(map).filter(Boolean) : [];
}

function linkItem(item) {
  const label = str(item?.label, 80);
  const target = href(item?.href);
  return label && target ? { label, href: target } : null;
}

function heading(value, fallback) {
  return {
    eyebrow: str(value?.eyebrow ?? fallback.eyebrow, 60),
    title: str(value?.title ?? fallback.title, 160),
    description: str(value?.description ?? fallback.description, 400),
  };
}

const SANITISE = {
  navigation: (v) => ({ links: list(v?.links, linkItem, 8) }),

  home: (v) => {
    const d = DEFAULTS.home;
    return {
      assurances: list(
        v?.assurances,
        (a) => {
          const title = str(a?.title, 80);
          return title ? { title, body: str(a?.body, 240) } : null;
        },
        8
      ),
      collection: heading(v?.collection, d.collection),
      categories: heading(v?.categories, d.categories),
      statement: heading(v?.statement, d.statement),
      howItWorks: {
        eyebrow: str(v?.howItWorks?.eyebrow ?? d.howItWorks.eyebrow, 60),
        title: str(v?.howItWorks?.title ?? d.howItWorks.title, 160),
        steps: list(
          v?.howItWorks?.steps,
          (s) => {
            const title = str(s?.title, 80);
            return title ? { title, body: str(s?.body, 300), href: href(s?.href), hrefLabel: str(s?.hrefLabel, 60) } : null;
          },
          6
        ),
      },
      artists: heading(v?.artists, d.artists),
      justIn: heading(v?.justIn, d.justIn),
      closing: {
        eyebrow: str(v?.closing?.eyebrow ?? d.closing.eyebrow, 60),
        title: str(v?.closing?.title ?? d.closing.title, 160),
        body: str(v?.closing?.body ?? d.closing.body, 400),
        primaryLabel: str(v?.closing?.primaryLabel ?? d.closing.primaryLabel, 60),
        primaryLink: href(v?.closing?.primaryLink ?? d.closing.primaryLink),
        secondaryLabel: str(v?.closing?.secondaryLabel ?? d.closing.secondaryLabel, 60),
        secondaryLink: href(v?.closing?.secondaryLink ?? d.closing.secondaryLink),
      },
    };
  },

  advisor: async (v) => ({
    enabled: v?.enabled !== false,
    title: str(v?.title, 120),
    body: str(v?.body, 800),
    ctaLabel: str(v?.ctaLabel, 60),
    ctaLink: href(v?.ctaLink),
    imageUrl: await storeImage(v?.imageUrl, 'storefront'),
  }),

  auth: async (v) => ({
    eyebrow: str(v?.eyebrow, 60),
    heading: str(v?.heading, 120),
    body: str(v?.body, 600),
    imageUrl: await storeImage(v?.imageUrl, 'storefront'),
  }),

  footer: (v) => ({
    tagline: str(v?.tagline, 400),
    newsletterLabel: str(v?.newsletterLabel, 60),
    copyright: str(v?.copyright, 120),
    columns: list(
      v?.columns,
      (c) => {
        const title = str(c?.heading, 60);
        return title ? { heading: title, links: list(c?.links, linkItem, 10) } : null;
      },
      5
    ),
    legalLinks: list(v?.legalLinks, linkItem, 6),
  }),

  contact: (v) => ({
    topics: list(v?.topics, (t) => str(t, 60) || null, 10),
    routes: list(
      v?.routes,
      (r) => {
        const item = linkItem(r);
        return item ? { ...item, detail: str(r?.detail, 200) } : null;
      },
      8
    ),
  }),
};

// --------------------------------------------------------------- reading ---

/** Every section, with defaults standing in for those never saved. */
async function readContent() {
  const doc = await StorefrontContent.findOne({ key: 'storefront' }).lean();
  const content = {};
  for (const section of SECTIONS) {
    // Shallow merge, so a field added to the defaults later still reaches a
    // section that was saved before it existed.
    content[section] = doc?.[section] ? { ...DEFAULTS[section], ...doc[section] } : DEFAULTS[section];
  }
  return { content, updatedAt: doc?.updatedAt || null, updatedBy: doc?.updatedBy || '' };
}

exports.readContent = readContent;

/** @route GET /api/admin/buyer/content */
exports.getAdminContent = async (req, res) => {
  try {
    const { content, updatedAt, updatedBy } = await readContent();
    res.json({ success: true, data: { content, defaults: DEFAULTS, updatedAt, updatedBy } });
  } catch (error) {
    console.error('Error loading storefront content:', error);
    res.status(500).json({ success: false, message: 'Failed to load storefront content' });
  }
};

/** @route PUT /api/admin/buyer/content/:section — body is the whole section; `{ reset: true }` restores defaults. */
exports.updateSection = async (req, res) => {
  const section = req.params.section;
  if (!SECTIONS.includes(section)) {
    return res.status(404).json({ success: false, message: `Unknown section "${section}"` });
  }
  try {
    const value = req.body?.reset ? null : await SANITISE[section](req.body || {});
    const doc = await StorefrontContent.findOneAndUpdate(
      { key: 'storefront' },
      { $set: { [section]: value, updatedBy: req.admin?.email || 'admin' } },
      { upsert: true, returnDocument: 'after' }
    ).lean();
    res.json({
      success: true,
      message: value === null ? 'Section reset to the original copy' : 'Saved — live on the storefront now',
      data: { section, value: doc[section] ?? DEFAULTS[section] },
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error(`Error saving storefront section ${section}:`, error);
    res.status(500).json({ success: false, message: 'Failed to save this section' });
  }
};

/** @route POST /api/admin/buyer/uploads — { image: dataUrl, folder? } → { url } on Cloudinary. */
exports.uploadImage = async (req, res) => {
  try {
    const folder = /^[a-z0-9-]{1,40}$/.test(String(req.body?.folder || '')) ? req.body.folder : 'storefront';
    const url = await storeImage(req.body?.image, folder);
    if (!url) return res.status(400).json({ success: false, message: 'Pick an image to upload' });
    res.status(201).json({ success: true, data: { url } });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('Error uploading image:', error);
    res.status(502).json({ success: false, message: `Cloudinary rejected the upload: ${error.message}` });
  }
};
