const cloudinary = require('cloudinary').v2;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const MAX_DATA_URL_BYTES = 12 * 1024 * 1024;

function isConfigured() {
  return Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);
}

/**
 * Store an admin-supplied image on Cloudinary and return its https URL.
 *
 * - An existing http(s) URL is kept as is (the admin echoed the current image).
 * - An empty value clears the image.
 * - A data: URI (a file picked in the admin panel) is uploaded.
 * Nothing else is accepted, so a raw blob never lands in MongoDB.
 */
async function storeImage(input, folder) {
  const value = String(input || '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  if (!/^data:image\/(png|jpe?g|webp|gif|avif|svg\+xml);base64,/i.test(value)) {
    const error = new Error('Images must be a picked file or an https URL');
    error.status = 400;
    throw error;
  }
  if (value.length > MAX_DATA_URL_BYTES * 1.37) {
    const error = new Error('That image is too large; keep uploads under 12 MB');
    error.status = 400;
    throw error;
  }
  if (!isConfigured()) {
    const error = new Error(
      'Image uploads need CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET on the backend'
    );
    error.status = 503;
    throw error;
  }
  const result = await cloudinary.uploader.upload(value, {
    folder: `kalivo/${folder}`,
    resource_type: 'image',
  });
  return result.secure_url;
}

module.exports = { storeImage, isConfigured };
