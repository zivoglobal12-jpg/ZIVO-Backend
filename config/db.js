const mongoose = require('mongoose');

let isConnected = false;

const connectDB = async () => {
  if (isConnected || mongoose.connection.readyState >= 1) {
    return true;
  }

  if (!process.env.MONGO_URI) {
    console.error("CRITICAL ERROR: MONGO_URI environment variable is missing in Vercel settings!");
    return false;
  }


  try {
    const conn = await mongoose.connect(process.env.MONGO_URI, {
      serverSelectionTimeoutMS: 5000 // 5 sec timeout instead of waiting 10s buffering
    });
    isConnected = !!conn.connections[0].readyState;
    console.log(`MongoDB Connected: ${conn.connection.host}`);
    return true;
  } catch (error) {
    console.error(`MongoDB Connection Error: ${error.message}`);
    return false;
  }
};

// Middleware to ensure DB is connected before processing requests
const ensureDbConnected = async (req, res, next) => {
  const connected = await connectDB();
  if (!connected && mongoose.connection.readyState !== 1) {
    return res.status(500).json({
      success: false,
      message: "Database connection error on Vercel server. Check if MONGO_URI is set in Vercel Environment Variables and MongoDB Atlas IP is set to 0.0.0.0/0.",
      error: "MongoDB Connection Failed"
    });
  }
  next();
};

module.exports = { connectDB, ensureDbConnected };


