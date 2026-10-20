/**
 * Market USD → INR rate from free public sources (no API key):
 *   1. open.er-api.com (ExchangeRate-API open access; refreshed once a day)
 *   2. api.frankfurter.app (European Central Bank reference rate; working days)
 * The first source that answers with a sane number wins. These are daily
 * reference rates, not tick-by-tick trading prices.
 */

const SOURCES = [
  {
    name: 'open.er-api.com',
    url: 'https://open.er-api.com/v6/latest/USD',
    read: (j) => (j && j.result === 'success' ? Number(j.rates && j.rates.INR) : NaN),
  },
  {
    name: 'frankfurter (ECB)',
    url: 'https://api.frankfurter.app/latest?from=USD&to=INR',
    read: (j) => Number(j && j.rates && j.rates.INR),
  },
];

async function fetchJson(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Returns { rate, source } or throws when no source answered. */
async function fetchLiveUsdInr({ timeoutMs = 4000 } = {}) {
  const errors = [];
  for (const source of SOURCES) {
    try {
      const rate = source.read(await fetchJson(source.url, timeoutMs));
      // Guard against a broken feed: INR per USD has been ~40–200 for decades.
      if (Number.isFinite(rate) && rate > 20 && rate < 500) {
        return { rate: Math.round(rate * 10000) / 10000, source: source.name };
      }
      errors.push(`${source.name}: unexpected value`);
    } catch (error) {
      errors.push(`${source.name}: ${error.message}`);
    }
  }
  throw new Error(`No live exchange rate available (${errors.join('; ')})`);
}

module.exports = { fetchLiveUsdInr };
