const mongoose = require('mongoose');

const articleSchema = new mongoose.Schema(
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
    excerpt: { type: String, default: '' },
    // Plain-text body; blank line separates a paragraph. No HTML so the renderer
    // never has to trust stored markup.
    body: { type: String, default: '' },
    category: { type: String, default: 'Journal' },
    coverImageUrl: { type: String, default: '' },
    author: { type: String, default: 'Kalivo Editorial' },
    status: { type: String, enum: ['draft', 'published'], default: 'draft' },
    publishedAt: { type: Date, default: null },
    updatedBy: { type: String, default: '' },
  },
  { timestamps: true }
);

articleSchema.statics.STATUSES = ['draft', 'published'];

module.exports = mongoose.model('Article', articleSchema);
