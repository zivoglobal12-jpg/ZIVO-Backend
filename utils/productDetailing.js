/**
 * Warehouse detailing: once an artwork reaches the warehouse, Kalivo shoots its
 * own photos and video and writes the listing. Buyers see only this content.
 *
 * Publishing copies the detailing onto the artwork's public fields (title,
 * imageUrl, additionalImages, videos …), so every buyer query, filter, cart and
 * order uses it. The seller's own listing is kept in `sellerOriginal` first.
 */

const TEXT_FIELDS = [
  { key: 'title', label: 'Title', required: true, max: 160 },
  { key: 'artistName', label: 'Artist name', required: true, max: 120 },
  { key: 'category', label: 'Category', required: true, max: 80 },
  { key: 'medium', label: 'Medium & technique', required: true, max: 160 },
  { key: 'dimensions', label: 'Dimensions', required: true, max: 120 },
  { key: 'year', label: 'Year', required: true, max: 20 },
  { key: 'condition', label: 'Condition', required: true, max: 200 },
  { key: 'description', label: 'Description', required: true, max: 5000, min: 40 },
  { key: 'certificateNumber', label: 'Certificate number', required: false, max: 80 },
  { key: 'shipsFrom', label: 'Ships from', required: false, max: 120 },
];

const MIN_GALLERY = 2;
const MAX_GALLERY = 12;
const MIN_VIDEOS = 1;
const MAX_VIDEOS = 3;

/** Only media uploaded to Kalivo's own Cloudinary account is accepted. */
function isOwnMedia(url) {
  const cloud = process.env.CLOUDINARY_CLOUD_NAME;
  return typeof url === 'string' && !!cloud && url.startsWith(`https://res.cloudinary.com/${cloud}/`) && url.length < 600;
}

function cleanText(value, max) {
  return String(value ?? '').replace(/\s+$/g, '').trim().slice(0, max);
}

/** Validate what the admin sent. Returns { value, error }. Incomplete drafts are allowed. */
function normalize(input = {}) {
  const value = {};
  for (const f of TEXT_FIELDS) value[f.key] = cleanText(input[f.key], f.max);

  const media = (url) => (url ? (isOwnMedia(url) ? url : null) : '');
  const hero = media(input.heroImage);
  if (hero === null) return { error: 'Upload the hero photo through this page' };
  value.heroImage = hero;

  const images = Array.isArray(input.images) ? input.images.filter(Boolean) : [];
  if (images.length > MAX_GALLERY) return { error: `Add at most ${MAX_GALLERY} gallery photos` };
  if (images.some((u) => !isOwnMedia(u))) return { error: 'Upload every gallery photo through this page' };
  value.images = [...new Set(images)];

  const videos = Array.isArray(input.videos) ? input.videos.filter((v) => v && v.url) : [];
  if (videos.length > MAX_VIDEOS) return { error: `Add at most ${MAX_VIDEOS} videos` };
  if (videos.some((v) => !isOwnMedia(v.url) || (v.thumbnail && !isOwnMedia(v.thumbnail)))) {
    return { error: 'Upload every video through this page' };
  }
  value.videos = videos.map((v) => ({ url: v.url, thumbnail: v.thumbnail || '', title: cleanText(v.title, 120) }));

  const cert = media(input.certificateUrl);
  if (cert === null) return { error: 'Upload the certificate through this page' };
  value.certificateUrl = cert;
  return { value };
}

/** Labels of required items still missing; empty when ready for buyers. */
function missing(d) {
  if (!d) return ['Warehouse detailing'];
  const out = [];
  for (const f of TEXT_FIELDS) {
    if (!f.required) continue;
    const v = String(d[f.key] || '');
    if (!v) out.push(f.label);
    else if (f.min && v.length < f.min) out.push(`${f.label} (at least ${f.min} characters)`);
  }
  if (!d.heroImage) out.push('Hero photo');
  if ((d.images || []).length < MIN_GALLERY) out.push(`At least ${MIN_GALLERY} gallery photos`);
  if ((d.videos || []).length < MIN_VIDEOS) out.push(`At least ${MIN_VIDEOS} video`);
  return out;
}

/** Keep the seller's own listing once, before the public fields are replaced. */
function snapshotSeller(artwork) {
  if (artwork.sellerOriginal?.capturedAt) return;
  artwork.sellerOriginal = {
    title: artwork.title,
    artistName: artwork.artistName,
    category: artwork.category,
    medium: artwork.medium,
    dimensions: artwork.dimensions,
    year: artwork.year,
    description: artwork.description,
    condition: artwork.condition,
    certificateNumber: artwork.certificateNumber,
    certificateUrl: artwork.certificateUrl,
    imageUrl: artwork.imageUrl,
    additionalImages: [...(artwork.additionalImages || [])],
    videoUrl: artwork.videoUrl,
    videos: (artwork.videos || []).map((v) => ({ title: v.title, url: v.url, thumbnail: v.thumbnail })),
    location: artwork.location,
    capturedAt: new Date(),
  };
  artwork.markModified('sellerOriginal');
}

/** Put the detailing on the buyer-facing fields. Call only when missing() is empty. */
function applyToPublic(artwork) {
  const d = artwork.detailing;
  snapshotSeller(artwork);
  artwork.title = d.title;
  artwork.artistName = d.artistName;
  artwork.category = d.category;
  artwork.medium = d.medium;
  artwork.dimensions = d.dimensions;
  artwork.year = d.year;
  artwork.condition = d.condition;
  artwork.description = d.description;
  artwork.certificateNumber = d.certificateNumber || '';
  artwork.certificateUrl = d.certificateUrl || '';
  artwork.imageUrl = d.heroImage;
  artwork.additionalImages = d.images;
  artwork.videoUrl = d.videos[0]?.url || '';
  artwork.videos = d.videos.map((v) => ({ title: v.title, url: v.url, thumbnail: v.thumbnail }));
  // The seller's address never reaches buyers; only the warehouse "ships from".
  artwork.location = d.shipsFrom || '';
}

/** The seller's listing as they sent it (snapshot, or the live fields before publishing). */
function sellerView(a) {
  const o = a.sellerOriginal;
  if (o?.capturedAt) return o;
  return {
    title: a.title,
    artistName: a.artistName,
    category: a.category,
    medium: a.medium,
    dimensions: a.dimensions,
    year: a.year,
    description: a.description,
    condition: a.condition,
    certificateNumber: a.certificateNumber,
    certificateUrl: a.certificateUrl,
    imageUrl: a.imageUrl,
    additionalImages: a.additionalImages || [],
    videoUrl: a.videoUrl,
    videos: a.videos || [],
    location: a.location,
  };
}

module.exports = { TEXT_FIELDS, MIN_GALLERY, MAX_GALLERY, MIN_VIDEOS, MAX_VIDEOS, normalize, missing, applyToPublic, sellerView, isOwnMedia };
