const mongoose = require('mongoose');

/**
 * Editable storefront copy and imagery: navigation, home sections, the art
 * advisor band, the sign-in panel, footer and contact page. One document,
 * keyed 'storefront'. Each section is stored whole; sections never saved fall
 * back to utils/storefrontDefaults.js.
 *
 * Sections are Mixed because each has its own shape; the controller sanitises
 * every field before it is written.
 */
const storefrontContentSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'storefront', unique: true },
    navigation: { type: mongoose.Schema.Types.Mixed, default: null },
    home: { type: mongoose.Schema.Types.Mixed, default: null },
    advisor: { type: mongoose.Schema.Types.Mixed, default: null },
    auth: { type: mongoose.Schema.Types.Mixed, default: null },
    footer: { type: mongoose.Schema.Types.Mixed, default: null },
    contact: { type: mongoose.Schema.Types.Mixed, default: null },
    updatedBy: { type: String, default: '' },
  },
  { timestamps: true, minimize: false }
);

module.exports = mongoose.model('StorefrontContent', storefrontContentSchema);
