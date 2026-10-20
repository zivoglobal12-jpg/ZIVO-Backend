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

const LIVE_MAX_AGE_MS = 60 * 60 * 1000; // refresh the market rate hourly
const LIVE_STALE_LIMIT_MS = 7 * 24 * 60 * 60 * 1000; // an old market rate beats none, for a week
let refreshing = null;

function envRate() {
  const env = Number(process.env.USD_TO_INR_RATE);
  return Number.isFinite(env) && env > 0 ? env : null;
}

/** Fetch the market rate and store it on the settings document (shared by every serverless instance). */
async function refreshLiveRate() {
  if (!refreshing) {
    refreshing = (async () => {
      const { fetchLiveUsdInr } = require('./liveRate');
      const { rate, source } = await fetchLiveUsdInr();
      await StoreSettings.updateOne(
        { key: 'store' },
        { $set: { liveUsdToInrRate: rate, liveRateUpdatedAt: new Date(), liveRateSource: source } }
      );
      invalidate();
      return { rate, source, updatedAt: new Date() };
    })().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

/**
 * The USD → INR rate in use, and where it came from:
 *   live mode   the market rate (refreshed hourly); if the feed is down, the
 *               last market rate (up to a week old), then the admin's rate,
 *               then USD_TO_INR_RATE
 *   manual mode the admin's rate, then USD_TO_INR_RATE
 * Returns { rate, mode, source, updatedAt } with rate null when nothing is set.
 */
async function getRateInfo() {
  const settings = await getStoreSettings();
  const manual = settings.usdToInrRate > 0 ? settings.usdToInrRate : null;
  const mode = settings.rateMode === 'manual' ? 'manual' : 'live';

  if (mode === 'manual') {
    if (manual) return { rate: manual, mode, source: 'admin', updatedAt: settings.updatedAt || null };
    return { rate: envRate(), mode, source: 'environment', updatedAt: null };
  }

  const age = settings.liveRateUpdatedAt ? Date.now() - new Date(settings.liveRateUpdatedAt).getTime() : Infinity;
  if (settings.liveUsdToInrRate > 0 && age < LIVE_MAX_AGE_MS) {
    return { rate: settings.liveUsdToInrRate, mode, source: settings.liveRateSource, updatedAt: settings.liveRateUpdatedAt };
  }
  try {
    const fresh = await refreshLiveRate();
    return { rate: fresh.rate, mode, source: fresh.source, updatedAt: fresh.updatedAt };
  } catch (error) {
    console.error('[live-rate]', error.message);
    if (settings.liveUsdToInrRate > 0 && age < LIVE_STALE_LIMIT_MS) {
      return { rate: settings.liveUsdToInrRate, mode, source: `${settings.liveRateSource} (last known)`, updatedAt: settings.liveRateUpdatedAt };
    }
    if (manual) return { rate: manual, mode, source: 'admin (live feed unavailable)', updatedAt: settings.updatedAt || null };
    return { rate: envRate(), mode, source: 'environment (live feed unavailable)', updatedAt: null };
  }
}

/** The rate prices and checkout use, or null when none is available. */
async function getUsdToInrRate() {
  return (await getRateInfo()).rate;
}

module.exports = { getStoreSettings, getUsdToInrRate, getRateInfo, refreshLiveRate, invalidate };
