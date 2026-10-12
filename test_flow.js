const apiUrl = 'http://localhost:5000/api';

async function runTest() {
  try {
    console.log("Starting flow test...");

    // 1. Register Seller
    console.log("Registering seller...");
    const sellerRes = await fetch(`${apiUrl}/seller-auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: "Test Seller",
        email: `seller_${Date.now()}@test.com`,
        phone: `999${Date.now().toString().slice(-7)}`,
        password: "Password123"
      })
    });
    const sellerData = await sellerRes.json();
    if (!sellerData.success && !sellerData.token) {
        console.error("Seller registration failed", sellerData);
        // Maybe email or phone is already taken, try login instead if we had fixed credentials.
    }
    const sellerToken = sellerData.token;
    console.log("Seller registered successfully. Token length:", sellerToken?.length);

    // 2. Upload Art
    console.log("Uploading art...");
    const artPayload = {
      title: "Test Art " + Date.now(),
      artistName: "Picasso Jr",
      price: 5000,
      imageUrl: "https://example.com/test_image.jpg",
      category: "Paintings",
      medium: "Oil on Canvas",
      description: "Test description",
      dimensions: "10x10",
      year: "2023"
    };

    const artRes = await fetch(`${apiUrl}/seller-auth/artworks/upload`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sellerToken}`
      },
      body: JSON.stringify(artPayload)
    });
    const artData = await artRes.json();
    if (!artData.success) {
       console.error("Art upload failed", artData);
       return;
    }
    const artworkId = artData.data._id;
    console.log("Art uploaded successfully. Artwork ID:", artworkId);
    console.log("Initial Art Status:", artData.data.status);

    // 3. Reviewer accepts (simulated via API call that matches the logic)
    console.log("Simulating Reviewer accepting the art...");
    const reviewAcceptRes = await fetch(`${apiUrl}/reviews/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        artworkId: artworkId,
        aiPrice: 5000 // same as listed price -> should be accepted based on reviewController
      })
    });
    const reviewAcceptData = await reviewAcceptRes.json();
    console.log("Review Accept Response:", reviewAcceptData);
    
    // 4. Verify Art Status
    const artVerifyRes = await fetch(`${apiUrl}/seller-auth/artworks/${artworkId}`, {
        headers: { 'Authorization': `Bearer ${sellerToken}` }
    });
    const artVerifyData = await artVerifyRes.json();
    console.log("Art status after acceptance:", artVerifyData.data.status);

    // 5. Test Rejection Flow
    console.log("\n--- Testing Rejection Flow ---");
    const artRes2 = await fetch(`${apiUrl}/seller-auth/artworks/upload`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sellerToken}`
      },
      body: JSON.stringify({...artPayload, title: "Test Art Reject " + Date.now()})
    });
    const artData2 = await artRes2.json();
    const artworkId2 = artData2.data._id;
    console.log("Art 2 uploaded. Artwork ID:", artworkId2);

    const reviewRejectRes = await fetch(`${apiUrl}/reviews/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        artworkId: artworkId2,
        manualReject: true,
        reviewerNotes: "Not suitable"
      })
    });
    const reviewRejectData = await reviewRejectRes.json();
    console.log("Review Reject Response:", reviewRejectData);

    const artVerifyRes2 = await fetch(`${apiUrl}/seller-auth/artworks/${artworkId2}`, {
        headers: { 'Authorization': `Bearer ${sellerToken}` }
    });
    const artVerifyData2 = await artVerifyRes2.json();
    console.log("Art status after rejection:", artVerifyData2.data.status);

  } catch (err) {
    console.error("Test failed", err);
  }
}

runTest();
