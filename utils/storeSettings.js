const StoreSettings = require('../models/StoreSettings');

/**
 * Settings are read on every checkout and storefront load, so they are cached
 * briefly. An admin save calls `invalidate()`; other serverless instances pick
 * the change up when their cache expires.
 */
const CACHE_MS = 30 * 1000;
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
