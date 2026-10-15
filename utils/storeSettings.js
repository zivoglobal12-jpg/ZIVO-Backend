const StoreSettings = require('../models/StoreSettings');

/**
 * Settings are read on every checkout and storefront load, so they are cached
 * briefly. An admin save calls `invalidate()`; other serverless instances pick
 * the change up when their cache expires.
 */
const CACHE_MS = 30 * 1000;

const STARTER_ANNOUNCEMENTS = [
  { text: 'Complimentary insured shipping on every artwork', link: '', isActive: true },
  { text: 'Every piece is an original, reviewed by our curators', link: '', isActive: true },
];
let cached = null;
let cachedAt = 0;

async function getStoreSettings() {
  if (cached && Date.now() - cachedAt < CACHE_MS) return cached;
  let doc = await StoreSettings.findOne({ key: 'store' }).lean();
  if (!doc) {
    doc = (await StoreSettings.findOneAndUpdate(
      { key: 'store' },
      { $setOnInsert: { key: 'store' } },
      { upsert: true, returnDocument: 'after' }
    )).toObject();
  }
  if (!doc.announcementsSeeded) {
    // The bar's two standing lines, written once so the admin can edit or remove them.
    doc = await StoreSettings.findOneAndUpdate(
      { key: 'store' },
      {
        $set: {
          announcementsSeeded: true,
          ...(doc.announcements?.length ? {} : { announcements: STARTER_ANNOUNCEMENTS }),
        },
      },
      { returnDocument: 'after' }
    ).lean();
  }
  cached = doc;
  cachedAt = Date.now();
  return doc;
}

function invalidate() {
  cached = null;
  cachedAt = 0;
}

/** The rate checkout should use: the admin's, else the environment's, else null. */
async function getUsdToInrRate() {
  const settings = await getStoreSettings();
  if (settings.usdToInrRate && settings.usdToInrRate > 0) return settings.usdToInrRate;
  const env = Number(process.env.USD_TO_INR_RATE);
  return Number.isFinite(env) && env > 0 ? env : null;
}

module.exports = { getStoreSettings, getUsdToInrRate, invalidate };
