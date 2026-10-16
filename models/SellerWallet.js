const mongoose = require('mongoose');

/**
 * A seller's balances in integer paise. Changed only by utils/walletService,
 * always in the same database transaction as the WalletTransaction that
 * explains the change, so the ledger and the balances cannot disagree.
 *
 *   locked     credited at pickup, waiting for physical approval
 *   available  approved, free to withdraw
 *   reserved   held against a withdrawal request that is not settled yet
 *   withdrawn  paid out, lifetime total
 *
 * Every bucket is guarded at write time so none can go below zero.
 */
const sellerWalletSchema = new mongoose.Schema(
  {
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seller', required: true, unique: true },
    lockedPaise: { type: Number, default: 0, min: 0 },
    availablePaise: { type: Number, default: 0, min: 0 },
    reservedPaise: { type: Number, default: 0, min: 0 },
    withdrawnPaise: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model('SellerWallet', sellerWalletSchema);
