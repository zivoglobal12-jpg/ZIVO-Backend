const mongoose = require('mongoose');

const BLOCK_TYPES = ['paragraph', 'heading', 'list', 'steps', 'faq'];

const contentBlockSchema = new mongoose.Schema(
  {
    type: { type: String, enum: BLOCK_TYPES, default: 'paragraph' },
    heading: { type: String, default: '' },
    body: { type: String, default: '' },
    // list/steps use {label, detail}; faq uses {label as question, body as answer}.
    items: [
      {
        label: { type: String, default: '' },
        detail: { type: String, default: '' },
      },
    ],
  },
  { _id: true }
);

const sitePageSchema = new mongoose.Schema(
  {
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[a-z0-9-]+$/, 'Slug may only contain lowercase letters, numbers and hyphens'],
    },
    title: { type: String, required: true },
    subtitle: { type: String, default: '' },
    intro: { type: String, default: '' },
    metaDescription: { type: String, default: '' },
    blocks: { type: [contentBlockSchema], default: [] },
    published: { type: Boolean, default: false },
    updatedBy: { type: String, default: '' },
  },
  { timestamps: true }
);

sitePageSchema.statics.BLOCK_TYPES = BLOCK_TYPES;

module.exports = mongoose.model('SitePage', sitePageSchema);
