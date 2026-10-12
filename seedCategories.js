require('dotenv').config();
const mongoose = require('mongoose');
const cloudinary = require('cloudinary').v2;
const Metadata = require('./models/Metadata');

// Configure Cloudinary
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const categoriesToSeed = [
  {
    label: "Oil Paintings",
    value: "oil_paintings",
    sourceUrl: "https://images.unsplash.com/photo-1579783902614-a3fb3927b6a5?q=80&w=1000&auto=format&fit=crop"
  },
  {
    label: "Watercolors",
    value: "watercolors",
    sourceUrl: "https://images.unsplash.com/photo-1580136579312-94651dfd596d?q=80&w=1000&auto=format&fit=crop"
  },
  {
    label: "Sculptures",
    value: "sculptures",
    sourceUrl: "https://images.unsplash.com/photo-1544413660-299165566b1d?q=80&w=1000&auto=format&fit=crop"
  },
  {
    label: "Digital Art",
    value: "digital_art",
    sourceUrl: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?q=80&w=1000&auto=format&fit=crop"
  },
  {
    label: "Photography",
    value: "photography",
    sourceUrl: "https://images.unsplash.com/photo-1516214104703-d2507f62749a?q=80&w=1000&auto=format&fit=crop"
  },
  {
    label: "Abstract",
    value: "abstract",
    sourceUrl: "https://images.unsplash.com/photo-1541701494587-cb58502866ab?q=80&w=1000&auto=format&fit=crop"
  },
  {
    label: "Pop Art",
    value: "pop_art",
    sourceUrl: "https://images.unsplash.com/photo-1534447677768-be436bb09401?q=80&w=1000&auto=format&fit=crop"
  },
  {
    label: "Contemporary",
    value: "contemporary",
    sourceUrl: "https://images.unsplash.com/photo-1513364776144-60967b0f800f?q=80&w=1000&auto=format&fit=crop"
  },
  {
    label: "Minimalism",
    value: "minimalism",
    sourceUrl: "https://images.unsplash.com/photo-1494438639946-1ebd1d20bf85?q=80&w=1000&auto=format&fit=crop"
  },
  {
    label: "Street Art",
    value: "street_art",
    sourceUrl: "https://images.unsplash.com/photo-1499810631641-541e76d678a2?q=80&w=1000&auto=format&fit=crop"
  },
  {
    label: "Ceramics",
    value: "ceramics",
    sourceUrl: "https://images.unsplash.com/photo-1610701596007-11502861dcfa?q=80&w=1000&auto=format&fit=crop"
  },
  {
    label: "Drawings",
    value: "drawings",
    sourceUrl: "https://images.unsplash.com/photo-1513519245088-0e12902e5a38?q=80&w=1000&auto=format&fit=crop"
  },
  {
    label: "Portraits",
    value: "portraits",
    sourceUrl: "https://images.unsplash.com/photo-1544005313-94ddf0286df2?q=80&w=1000&auto=format&fit=crop"
  },
  {
    label: "Landscapes",
    value: "landscapes",
    sourceUrl: "https://images.unsplash.com/photo-1506744626753-1436eba1862c?q=80&w=1000&auto=format&fit=crop"
  },
  {
    label: "Textile Art",
    value: "textile_art",
    sourceUrl: "https://images.unsplash.com/photo-1605806616949-1e87b487cb2a?q=80&w=1000&auto=format&fit=crop"
  }
];

async function seedCategories() {
  try {
    console.log('Connecting to MongoDB...');
    await mongoose.connect(process.env.MONGO_URI);
    console.log('Connected to MongoDB successfully.');

    for (const cat of categoriesToSeed) {
      console.log(`Processing category: ${cat.label}...`);
      
      // Upload image to Cloudinary directly from the URL
      let uploadedUrl = '';
      try {
        const uploadResponse = await cloudinary.uploader.upload(cat.sourceUrl, {
          folder: 'kalivo_categories'
        });
        uploadedUrl = uploadResponse.secure_url;
        console.log(`✅ Uploaded to Cloudinary: ${uploadedUrl}`);
      } catch (uploadErr) {
        console.error(`❌ Failed to upload image for ${cat.label}:`, uploadErr);
        continue; // Skip if upload fails
      }

      // Check if it exists
      const existing = await Metadata.findOne({ type: 'category', value: cat.value });
      if (existing) {
        existing.imageUrl = uploadedUrl;
        existing.label = cat.label;
        await existing.save();
        console.log(`✅ Updated existing category: ${cat.label}`);
      } else {
        const newCat = new Metadata({
          type: 'category',
          label: cat.label,
          value: cat.value,
          imageUrl: uploadedUrl,
          isActive: true
        });
        await newCat.save();
        console.log(`✅ Created new category: ${cat.label}`);
      }
    }

    console.log('🎉 Seeding completed successfully!');
    process.exit(0);
  } catch (error) {
    console.error('Error during seeding:', error);
    process.exit(1);
  }
}

seedCategories();
