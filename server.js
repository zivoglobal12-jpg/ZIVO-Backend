const express = require('express');
const cors = require('cors');
require('dotenv').config();
const { connectDB, ensureDbConnected } = require('./config/db');
const authRoutes = require('./routes/authRoutes');
const sellerRoutes = require('./routes/sellerRoutes');
const sellerAuthRoutes = require('./routes/sellerAuthRoutes');
const artworkRoutes = require('./routes/artworkRoutes');
const metadataRoutes = require('./routes/metadataRoutes');
const reviewerAuthRoutes = require('./routes/reviewerAuthRoutes');
const publicArtworkRoutes = require('./routes/publicArtworkRoutes');
const reviewRoutes = require('./routes/reviewRoutes');
const chatRoutes = require('./routes/chatRoutes');
const appContentRoutes = require('./routes/appContentRoutes');
const buyerRoutes = require('./routes/buyerRoutes');
const buyerAuthRoutes = require('./routes/buyerAuthRoutes');
const buyerOfferRoutes = require('./routes/buyerOfferRoutes');
const buyerAdminRoutes = require('./routes/buyerAdminRoutes');
const subAdminRoutes = require('./routes/subAdminRoutes');
const employeeRoutes = require('./routes/employeeRoutes');
const productAdminRoutes = require('./routes/productAdminRoutes');
const payoutAppealRoutes = require('./routes/payoutAppealRoutes');
const sellerOpsAdminRoutes = require('./routes/sellerOpsAdminRoutes');
const { deliveryRouter, verificationRouter, withdrawalRouter } = require('./routes/opsAdminRoutes');
const deliveryRoutes = require('./routes/deliveryRoutes');
const siteContentRoutes = require('./routes/siteContentRoutes');
const razorpayWebhookRoutes = require('./routes/razorpayWebhookRoutes');
const Admin = require('./models/Admin');

// Connect to database
connectDB();

const app = express();

app.use(cors());

// The webhook must read the untouched request bytes, so it is mounted with a raw
// body parser ahead of express.json(), which would otherwise consume them.
app.use('/api/webhooks/razorpay', express.raw({ type: '*/*' }), razorpayWebhookRoutes);

app.use(express.json({ limit: '500mb' }));
app.use(express.urlencoded({ limit: '500mb', extended: true }));
app.use(ensureDbConnected);

// Mount routers
const adminRoutes = require('./routes/adminRoutes');
const taxRoutes = require('./routes/taxRoutes');
app.use('/api/tax-documents', taxRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/admin/buyer', buyerAdminRoutes);
app.use('/api/admin/sub-admins', subAdminRoutes);
app.use('/api/admin/employees', employeeRoutes);
app.use('/api/admin/products', productAdminRoutes);
app.use('/api/admin/payout-appeals', payoutAppealRoutes);
app.use('/api/admin/insights', require('./routes/adminInsightsRoutes'));
app.use('/api/admin/seller-ops', sellerOpsAdminRoutes);
app.use('/api/admin/delivery', deliveryRouter);
app.use('/api/admin/product-verification', verificationRouter);
app.use('/api/admin/withdrawals', withdrawalRouter);
app.use('/api/delivery', deliveryRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/seller-auth', sellerAuthRoutes);
app.use('/api/seller-auth/artworks', artworkRoutes);
app.use('/api/sellers', sellerRoutes);
app.use('/api/metadata', metadataRoutes);
app.use('/api/reviewer-auth', reviewerAuthRoutes);
app.use('/api/artworks', publicArtworkRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/content', appContentRoutes);
app.use('/api/buyer', buyerRoutes);
app.use('/api/buyer-auth', buyerAuthRoutes);
app.use('/api/buyer-offers', buyerOfferRoutes);
app.use('/api/site', siteContentRoutes);

// Root route for health check
app.get('/', (req, res) => {
  res.json({
    success: true,
    message: "Kalivo API Serverless Backend 🚀",
    environment: process.env.NODE_ENV || 'production',
    timestamp: new Date().toISOString()
  });
});

const PORT = process.env.PORT || 5000;

// Seed default admin if none exists
const seedAdmin = async () => {
  try {
    const adminCount = await Admin.countDocuments();
    if (adminCount === 0) {
      console.log('No admin found. Creating default admin...');
      const defaultAdmin = new Admin({
        name: 'Kalivo Admin',
        email: process.env.ADMIN_EMAIL || 'admin@kalivo.com',
        password: process.env.ADMIN_PASSWORD || 'admin123',
        role: 'superadmin'
      });
      await defaultAdmin.save();
      console.log('Default admin created successfully.');
    }
  } catch (error) {
    console.error('Error seeding admin:', error);
  }
};

const Metadata = require('./models/Metadata');
const seedMetadata = async () => {
  try {
    const metadataCount = await Metadata.countDocuments();
    if (metadataCount === 0) {
      console.log('No metadata found. Seeding default categories, mediums, and conditions...');
      const defaults = [
        { type: 'category', label: 'Paintings', value: 'Paintings' },
        { type: 'category', label: 'Sculpture', value: 'Sculpture' },
        { type: 'category', label: 'Photography', value: 'Photography' },
        { type: 'category', label: 'Works on Paper', value: 'Works on Paper' },
        { type: 'category', label: 'Mixed Media', value: 'Mixed Media' },
        { type: 'category', label: 'Digital & NFT', value: 'Digital & NFT' },

        { type: 'medium', label: 'Oil on Canvas', value: 'Oil on Canvas' },
        { type: 'medium', label: 'Acrylic on Canvas', value: 'Acrylic on Canvas' },
        { type: 'medium', label: 'Acrylic & Mixed Media', value: 'Acrylic & Mixed Media' },
        { type: 'medium', label: 'Bronze Sculpture', value: 'Bronze Sculpture' },
        { type: 'medium', label: 'Watercolor', value: 'Watercolor' },
        { type: 'medium', label: 'Photography Print', value: 'Photography Print' },
        { type: 'medium', label: 'Other', value: 'Other' },

        { type: 'condition', label: 'Excellent', value: 'Excellent' },
        { type: 'condition', label: 'Good', value: 'Good' },
        { type: 'condition', label: 'Fair', value: 'Fair' },
        { type: 'condition', label: 'Needs Restoration', value: 'Needs Restoration' }
      ];
      await Metadata.insertMany(defaults);
      console.log('Default metadata seeded successfully.');
    }
  } catch (error) {
    console.error('Error seeding metadata:', error);
  }
};

const { startCron } = require('./cron');

if (!process.env.VERCEL) {
  app.listen(PORT, '0.0.0.0', async () => {
    console.log(`Kalivo backend server running on http://0.0.0.0:${PORT}`);
    await seedAdmin();
    await seedMetadata();
    startCron();
  });
}

module.exports = app;
