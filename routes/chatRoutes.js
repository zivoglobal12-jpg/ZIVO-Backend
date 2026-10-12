const express = require('express');
const router = express.Router();

const mockArtistMessages = [
  {
    id: "m1",
    sender: "artist",
    name: "Sarah Jenkins",
    avatar: "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=250",
    text: "Hello Alex! I have uploaded the high-resolution lighting details and macro canvas scans for Case #REV-9901-ROLEX.",
    timestamp: "10:14 AM",
    attachment: null
  },
  {
    id: "m2",
    sender: "reviewer",
    name: "Alex Vance (You)",
    avatar: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=250",
    text: "Thanks Sarah. The AI Trust Audit came back with a 98.4% pattern match score. Can you confirm the Certificate of Authenticity serial number?",
    timestamp: "10:18 AM",
    attachment: null
  },
  {
    id: "m3",
    sender: "artist",
    name: "Sarah Jenkins",
    avatar: "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=250",
    text: "Yes! The physical serial number is COA-99218-EXP, signed in original archival ink on the reverse canvas fold.",
    timestamp: "10:22 AM",
    attachment: {
      type: "image",
      url: "https://images.unsplash.com/photo-1579783902614-a3fb3927b675?auto=format&fit=crop&q=80&w=400",
      title: "artwork_coa_inspection_scan.jpg"
    }
  }
];

const mockTeamMessages = [
  {
    id: "t1",
    sender: "Manager",
    role: "Review Manager",
    name: "Sarah Jenkins",
    avatar: "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=250",
    text: "Team, Case #RX-9921 is up for final valuation. Current offer is $105,000.",
    timestamp: "09:30 AM"
  },
  {
    id: "t2",
    sender: "Senior Expert",
    role: "Art Appraiser",
    name: "David Sterling",
    avatar: "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&q=80&w=250",
    text: "Market research shows comparable abstract expressionism pieces selling 12% higher this quarter.",
    timestamp: "09:42 AM",
    attachment: {
      type: "file",
      name: "risk_analysis_v2.pdf",
      size: "2.4 MB"
    }
  }
];

// GET /api/chat/messages?chatType=artist|team
router.get('/messages', (req, res) => {
  const chatType = req.query.chatType || 'artist';
  const data = chatType === 'team' ? mockTeamMessages : mockArtistMessages;
  res.json({
    success: true,
    data
  });
});

// POST /api/chat/messages
router.post('/messages', (req, res) => {
  const { chatType, text, sender, name, role } = req.body;
  const newMsg = {
    id: String(Date.now()),
    sender: sender || 'reviewer',
    name: name || 'Alex Vance (You)',
    role: role || 'Reviewer',
    avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=250',
    text: text || '',
    timestamp: 'Just now'
  };

  if (chatType === 'team') {
    mockTeamMessages.push(newMsg);
  } else {
    mockArtistMessages.push(newMsg);
  }

  res.json({
    success: true,
    data: newMsg
  });
});

module.exports = router;
