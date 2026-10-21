const Artwork = require('../models/Artwork');
const Seller = require('../models/Seller');
const { kycSummary } = require('../utils/aadhaar');
const Reviewer = require('../models/Reviewer');
const AppContent = require('../models/AppContent');
const cloudinary = require('cloudinary').v2;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// @desc    Upload new artwork
// @route   POST /api/seller-auth/artworks/upload
// @access  Private (Seller)
exports.uploadArtwork = async (req, res) => {
  try {
    const {
      imageUrl,
      additionalImages,
      title,
      artistName,
      category,
      medium,
      dimensions,
      year,
      description,
      condition,
      provenance,
      certificateUrl,
      certificateNumber,
      notes,
      price,
      estimatedValue,
      minPrice,
      videoUrl,
      location,
      locationType
    } = req.body;

    // Identity first: no listing without a valid Aadhaar on the account.
    const owner = await Seller.findById(req.seller._id).select('documents');
    const kyc = kycSummary(owner);
    if (!kyc.canUpload) {
      return res.status(403).json({ success: false, code: 'KYC_REQUIRED', message: kyc.message });
    }

    // Basic validation
    if (!title || !artistName || !price || !imageUrl) {
      return res.status(400).json({ success: false, message: 'Please provide all required fields (title, artist name, price, primary image).' });
    }

    let finalImageUrl = imageUrl;
    const finalAdditionalImages = [];
    let finalCertificateUrl = certificateUrl;
    let finalVideoUrl = videoUrl || '';

    // Helper function to upload any local file URI or base64 to Cloudinary
    const uploadMediaToCloudinary = async (mediaUri, folder) => {
      if (!mediaUri) return '';
      if (mediaUri.startsWith('http://') || mediaUri.startsWith('https://')) {
        return mediaUri;
      }
      if (mediaUri.startsWith('file://') || mediaUri.startsWith('content://')) {
        console.error('❌ Cannot upload Android local file paths from backend:', mediaUri);
        return '';
      }
      try {
        console.log(`☁️ Uploading media to Cloudinary folder "${folder}"...`);
        const uploadResponse = await cloudinary.uploader.upload(mediaUri, {
          folder,
          resource_type: 'auto',
        });
        console.log(`✅ Cloudinary Upload Success: ${uploadResponse.secure_url}`);
        return uploadResponse.secure_url;
      } catch (err) {
        console.error(`❌ Cloudinary upload failed for ${folder}:`, err);
        return mediaUri;
      }
    };

    // 1. Upload primary image
    if (imageUrl) {
      finalImageUrl = await uploadMediaToCloudinary(imageUrl, 'kalivo/artworks');
    }

    // 2. Upload additional images
    if (additionalImages && Array.isArray(additionalImages)) {
      for (const img of additionalImages) {
        if (img) {
          const uploadedUrl = await uploadMediaToCloudinary(img, 'kalivo/artworks');
          finalAdditionalImages.push(uploadedUrl);
        }
      }
    }

    // 3. Upload certificate
    if (certificateUrl) {
      finalCertificateUrl = await uploadMediaToCloudinary(certificateUrl, 'kalivo/certificates');
    }

    // 4. Upload video
    if (videoUrl) {
      finalVideoUrl = await uploadMediaToCloudinary(videoUrl, 'kalivo/artworks/videos');
    }

    // Convert strings to numbers where necessary
    const numericPrice = parseFloat(price) || 0;
    const numericEstValue = parseFloat(estimatedValue) || 0;
    const numericMinPrice = parseFloat(minPrice) || 0;

    // Auto-assign reviewer logic
    const reviewers = await Reviewer.find({ status: { $in: ['active', 'pending'] } }); // Assuming pending might be active too or just stick to what exists, but Reviewer model has 'active'. I'll use no filter if role is standard or just fetch all.
    let assignedReviewerId = null;
    
    if (reviewers.length > 0) {
      const reviewerStats = await Artwork.aggregate([
        { $match: { status: { $in: ['pending_review', 'under_review'] }, reviewerId: { $ne: null } } },
        { $group: { _id: '$reviewerId', count: { $sum: 1 } } }
      ]);
      
      const countMap = {};
      reviewerStats.forEach(stat => {
        countMap[stat._id.toString()] = stat.count;
      });
      
      let minCount = Infinity;
      reviewers.forEach(reviewer => {
        const count = countMap[reviewer._id.toString()] || 0;
        if (count < minCount) {
          minCount = count;
          assignedReviewerId = reviewer._id;
        }
      });
    }

    // Create the Artwork record
    const artwork = await Artwork.create({
      sellerId: req.seller._id,
      title,
      artistName,
      category,
      medium,
      dimensions,
      year,
      description,
      condition,
      provenance,
      certificateNumber,
      notes,
      price: numericPrice,
      estimatedValue: numericEstValue,
      minPrice: numericMinPrice,
      imageUrl: finalImageUrl,
      additionalImages: finalAdditionalImages,
      certificateUrl: finalCertificateUrl,
      videoUrl: finalVideoUrl,
      location: location || '',
      locationType: locationType || 'live',
      reviewerId: assignedReviewerId,
      assignmentExpiresAt: assignedReviewerId ? new Date(Date.now() + 24 * 60 * 60 * 1000) : null,
      status: 'pending_review',
      // Not on the buyer storefront until the admin buys, prices and publishes it.
      storefront: { published: false },
      sellerSubmission: {
        askingPriceInr: numericPrice,
        estimatedValueInr: numericEstValue,
        minPriceInr: numericMinPrice,
        location: location || '',
        locationType: locationType || 'live',
        submittedAt: new Date()
      },
      negotiation: [{ by: 'seller', action: 'listed', amount: numericPrice, note: 'Uploaded with this asking price' }]
    });

    res.status(201).json({
      success: true,
      message: 'Artwork uploaded successfully and is pending review.',
      data: artwork
    });
  } catch (error) {
    console.error('Error uploading artwork:', error);
    res.status(500).json({ success: false, message: 'Server error during artwork upload' });
  }
};

// @desc    Get all artworks for logged in seller
// @route   GET /api/seller-auth/artworks
// @access  Private (Seller)
exports.getSellerArtworks = async (req, res) => {
  try {
    const { search, status, page = 1, limit = 10 } = req.query;
    const filter = { sellerId: req.seller._id };

    if (search) {
      filter.$or = [
        { title: { $regex: search, $options: 'i' } },
        { artistName: { $regex: search, $options: 'i' } },
        { medium: { $regex: search, $options: 'i' } }
      ];
    }

    if (status && status !== 'All') {
      filter.status = status;
    }

    const pageNum = parseInt(page, 10);
    const limitNum = parseInt(limit, 10);
    const skip = (pageNum - 1) * limitNum;

    // Calculate total value and counts for the filtered set
    const aggregateResult = await Artwork.aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          totalValue: { $sum: '$price' },
          totalCount: { $sum: 1 }
        }
      }
    ]);

    const calculations = aggregateResult.length > 0 
      ? { totalValue: aggregateResult[0].totalValue, totalCount: aggregateResult[0].totalCount }
      : { totalValue: 0, totalCount: 0 };

    const artworks = await Artwork.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum);

    const savedIds = req.seller.savedArtworks ? req.seller.savedArtworks.map(id => id.toString()) : [];
    const artworksWithSavedStatus = artworks.map(art => {
      const artObj = art.toJSON();
      artObj.isSaved = savedIds.includes(artObj._id.toString());
      return artObj;
    });

    res.status(200).json({
      success: true,
      data: artworksWithSavedStatus,
      calculations,
      pagination: {
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(calculations.totalCount / limitNum)
      }
    });
  } catch (error) {
    console.error('Error fetching artworks:', error);
    res.status(500).json({ success: false, message: 'Server error fetching artworks' });
  }
};
// @desc    Get single artwork by ID
// @route   GET /api/seller-auth/artworks/:id
// @access  Private (Seller)
exports.getArtworkById = async (req, res) => {
  try {
    const artwork = await Artwork.findOne({ _id: req.params.id, sellerId: req.seller._id })
      .populate('reviewerId', 'name department avatarUrl');
    if (!artwork) {
      return res.status(404).json({ success: false, message: 'Artwork not found' });
    }

    const savedIds = req.seller.savedArtworks ? req.seller.savedArtworks.map(id => id.toString()) : [];
    const artObj = artwork.toJSON();
    artObj.isSaved = savedIds.includes(artObj._id.toString());

    res.status(200).json({
      success: true,
      data: artObj
    });
  } catch (error) {
    console.error('Error fetching artwork:', error);
    res.status(500).json({ success: false, message: 'Server error fetching artwork' });
  }
};

// @desc    Toggle save/unsave artwork to favorites
// @route   POST /api/seller-auth/artworks/:id/save
// @access  Private (Seller)
exports.toggleSavedArtwork = async (req, res) => {
  try {
    const artworkId = req.params.id;
    const seller = req.seller;

    // Check if already saved
    const isSaved = seller.savedArtworks && seller.savedArtworks.includes(artworkId);

    if (isSaved) {
      seller.savedArtworks = seller.savedArtworks.filter(id => id.toString() !== artworkId.toString());
    } else {
      if (!seller.savedArtworks) seller.savedArtworks = [];
      seller.savedArtworks.push(artworkId);
    }

    await seller.save();

    res.status(200).json({
      success: true,
      message: isSaved ? 'Artwork removed from favorites' : 'Artwork saved to favorites',
      isSaved: !isSaved
    });
  } catch (error) {
    console.error('Error toggling saved artwork:', error);
    res.status(500).json({ success: false, message: 'Server error saving artwork' });
  }
};

// @desc    Get saved artworks for logged in seller
// @route   GET /api/seller-auth/artworks/saved
// @access  Private (Seller)
exports.getSavedArtworks = async (req, res) => {
  try {
    const seller = await req.seller.populate({
      path: 'savedArtworks',
      options: { sort: { createdAt: -1 } }
    });

    const artworksWithSavedStatus = (seller.savedArtworks || []).map(art => {
      // By definition, these are saved
      const artObj = art.toJSON ? art.toJSON() : art;
      artObj.isSaved = true;
      return artObj;
    });

    res.status(200).json({
      success: true,
      data: artworksWithSavedStatus
    });
  } catch (error) {
    console.error('Error fetching saved artworks:', error);
    res.status(500).json({ success: false, message: 'Server error fetching saved artworks' });
  }
};

// @desc    Get all artworks (for reviewers)
// @route   GET /api/artworks
// @access  Public
exports.getAllArtworks = async (req, res) => {
  try {
    const artworks = await Artwork.find().populate('sellerId', 'name avatar');
    res.json({
      success: true,
      data: artworks
    });
  } catch (error) {
    console.error('Error fetching all artworks:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Accept reviewer offer
// @route   PUT /api/seller-auth/artworks/:id/accept-offer
// @access  Private (Seller)
exports.acceptOffer = async (req, res) => {
  try {
    const artwork = await Artwork.findOne({ _id: req.params.id, sellerId: req.seller._id });
    if (!artwork) return res.status(404).json({ success: false, message: 'Artwork not found' });
    
    if (artwork.currentOffer) {
      artwork.price = artwork.currentOffer;
    }
    artwork.status = 'active';
    artwork.negotiation.push({ by: 'seller', action: 'accepted', amount: Number(artwork.price), note: "Accepted the reviewer's offer" });
    await artwork.save();
    res.status(200).json({ success: true, message: 'Offer accepted successfully. Artwork is now active.', data: artwork });
  } catch (error) {
    console.error('Error in acceptOffer:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

// @desc    Submit counter offer to reviewer
// @route   PUT /api/seller-auth/artworks/:id/counter-offer
// @access  Private (Seller)
exports.counterOffer = async (req, res) => {
  try {
    const { amount } = req.body;
    const artwork = await Artwork.findOne({ _id: req.params.id, sellerId: req.seller._id });
    if (!artwork) return res.status(404).json({ success: false, message: 'Artwork not found' });
    
    if (artwork.counterOfferCount >= 3) {
      return res.status(403).json({ success: false, message: 'Maximum limit of 3 counter offers reached.' });
    }
    
    if (!amount) return res.status(400).json({ success: false, message: 'Counter offer amount required' });
    
    const numericAmount = Number(amount);
    
    artwork.status = 'counter_offer_under_review';
    artwork.currentOffer = numericAmount;
    artwork.counterOfferCount = (artwork.counterOfferCount || 0) + 1;
    artwork.negotiation.push({
      by: 'seller',
      action: 'counter',
      amount: numericAmount,
      note: req.body.note ? String(req.body.note).slice(0, 500) : `Counter offer ${artwork.counterOfferCount} of 3`,
    });
    
    await artwork.save();

    // Create Notification for Reviewer
    try {
      let doc = await AppContent.findOne({ contentType: 'notifications' });
      let notifData = doc ? doc.data : { notifications: [] };
      if (!Array.isArray(notifData.notifications)) {
        notifData.notifications = [];
      }

      const newNotif = {
        id: 'n-' + Date.now(),
        title: 'New Counter Offer Received',
        message: `Seller submitted a counter offer of ₹${numericAmount.toLocaleString()} for ${artwork.title}.`,
        target: 'reviewer',
        type: 'URGENT',
        category: 'URGENT',
        artworkId: artwork._id.toString(),
        read: false,
        date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
        timeAgo: 'Just now',
        createdAt: new Date().toISOString()
      };

      notifData.notifications.unshift(newNotif);

      await AppContent.findOneAndUpdate(
        { contentType: 'notifications' },
        { data: notifData },
        { new: true, upsert: true }
      );
    } catch (notifErr) {
      console.error('Failed to create notification:', notifErr);
    }

    res.status(200).json({ success: true, message: 'Counter offer submitted', data: artwork });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.getCloudinarySignature = (req, res) => {
  try {
    const timestamp = Math.round((new Date()).getTime() / 1000);
    const signature = cloudinary.utils.api_sign_request({ timestamp, folder: 'kalivo/artworks/videos' }, process.env.CLOUDINARY_API_SECRET);
    res.status(200).json({ success: true, timestamp, signature, cloudName: process.env.CLOUDINARY_CLOUD_NAME, apiKey: process.env.CLOUDINARY_API_KEY });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Signature generation failed' });
  }
};

