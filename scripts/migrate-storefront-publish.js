/**
 * One-time migration for the Products flow.
 *
 * Before: every artwork in status active / reserved / sold was on the buyer
 * storefront at the seller's price. After: only artworks with
 * storefront.published = true are. This marks the artworks buyers can see
 * today as already purchased and published at their current price, so
 * nothing disappears from the storefront when the new code goes live.
 * Artworks still in review are not touched. Nothing is deleted.
 *
 *   node scripts/migrate-storefront-publish.js          (dry run)
 *   node scripts/migrate-storefront-publish.js --apply
 */
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');

(async () => {
  const apply = process.argv.includes('--apply');
  await mongoose.connect(process.env.MONGO_URI);
  const col = mongoose.connection.db.collection('artworks');
  const filter = { status: { $in: ['active', 'reserved', 'sold'] }, 'storefront.published': { $exists: false } };
  const docs = await col.find(filter).project({ title: 1, status: 1, price: 1 }).toArray();
  console.log(`Database: ${mongoose.connection.db.databaseName}${apply ? '' : '  (dry run — add --apply to change)'}`);
  console.log(`${docs.length} artwork(s) currently visible to buyers will be marked published:`);
  docs.forEach((d) => console.log(`  - ${d.title} [${d.status}] ₹${d.price}`));

  if (apply && docs.length) {
    const now = new Date();
    let changed = 0;
    for (const d of docs) {
      const r = await col.updateOne(
        { _id: d._id, 'storefront.published': { $exists: false } },
        {
          $set: {
            'storefront.published': true,
            'storefront.priceInr': Number(d.price) || 0,
            'storefront.purchased': true,
            'storefront.purchasedVia': 'legacy',
            'storefront.purchasedAt': now,
            'storefront.publishedAt': now,
            'storefront.publishedBy': 'migration',
          },
        }
      );
      changed += r.modifiedCount;
    }
    console.log(`Updated ${changed}.`);
  }
  await mongoose.disconnect();
})().catch(async (error) => {
  console.error('Migration failed:', error.message);
  await mongoose.disconnect();
  process.exit(1);
});
