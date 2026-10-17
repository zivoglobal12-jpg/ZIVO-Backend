/**
 * One-time migration: make seller and reviewer email optional.
 *
 * The old `email_1` index is unique over every document, so a second account
 * without an email would collide on "no email". This replaces it with a unique
 * index that only covers documents that actually have an email. No document
 * is changed or deleted.
 *
 *   node scripts/migrate-optional-email.js          (dry run: shows what would change)
 *   node scripts/migrate-optional-email.js --apply  (makes the change)
 */
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');

const COLLECTIONS = ['sellers', 'reviewers'];
const PARTIAL = { email: { $type: 'string' } };

(async () => {
  const apply = process.argv.includes('--apply');
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  console.log(`Database: ${db.databaseName}${apply ? '' : '  (dry run — add --apply to change)'}`);

  for (const name of COLLECTIONS) {
    const col = db.collection(name);
    const current = (await col.indexes()).find((i) => i.name === 'email_1');
    if (current?.partialFilterExpression) {
      console.log(`${name}: already optional, nothing to do`);
      continue;
    }
    // Any duplicate email would stop the new unique index from building.
    const dupes = await col
      .aggregate([{ $match: PARTIAL }, { $group: { _id: '$email', n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }])
      .toArray();
    if (dupes.length) {
      console.log(`${name}: ${dupes.length} duplicate email(s) found — fix them first, skipping`);
      continue;
    }
    console.log(`${name}: replace email_1 (unique on all docs) with a unique index on docs that have an email`);
    if (!apply) continue;
    if (current) await col.dropIndex('email_1');
    await col.createIndex({ email: 1 }, { name: 'email_1', unique: true, partialFilterExpression: PARTIAL });
    console.log(`${name}: done`);
  }

  await mongoose.disconnect();
})().catch(async (error) => {
  console.error('Migration failed:', error.message);
  await mongoose.disconnect();
  process.exit(1);
});
