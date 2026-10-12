const Artwork = require('./models/Artwork');
const Reviewer = require('./models/Reviewer');

const startCron = () => {
  // Check every hour (3600000 ms), but for testing we can check every minute (60000 ms)
  setInterval(async () => {
    try {
      const now = new Date();
      // Find pending artworks where assignmentExpiresAt is in the past
      const expiredArtworks = await Artwork.find({
        status: { $in: ['pending_review', 'under_review'] },
        assignmentExpiresAt: { $lt: now, $ne: null }
      });

      if (expiredArtworks.length > 0) {
        console.log(`Found ${expiredArtworks.length} expired assignments. Reassigning...`);
        
        const reviewers = await Reviewer.find({ status: { $in: ['active', 'pending'] } });
        
        for (const artwork of expiredArtworks) {
          const oldReviewerId = artwork.reviewerId;
          
          // Reassign logic (simplified: just pick another one, or same if only 1 exists)
          let assignedReviewerId = null;
          if (reviewers.length > 0) {
            // Find reviewer with least assignments, excluding the old one if possible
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
              if (reviewers.length > 1 && reviewer._id.toString() === (oldReviewerId || '').toString()) {
                return; // Skip the old reviewer if there are other options
              }
              const count = countMap[reviewer._id.toString()] || 0;
              if (count < minCount) {
                minCount = count;
                assignedReviewerId = reviewer._id;
              }
            });
            
            // Fallback to first available if all are the old one
            if (!assignedReviewerId) {
               assignedReviewerId = reviewers[0]._id;
            }
          }
          
          artwork.reviewerId = assignedReviewerId;
          // Reset timer
          artwork.assignmentExpiresAt = assignedReviewerId ? new Date(Date.now() + 24 * 60 * 60 * 1000) : null;
          await artwork.save();
          console.log(`Reassigned artwork ${artwork._id} from ${oldReviewerId} to ${assignedReviewerId}`);
        }
      }
    } catch (err) {
      console.error('Error in assignment expiry cron:', err);
    }
  }, 60000); // Running every minute for demonstration/testing
};

module.exports = { startCron };
