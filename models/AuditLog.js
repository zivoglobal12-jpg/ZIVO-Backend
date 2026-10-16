const mongoose = require('mongoose');

/**
 * Who changed what, when, from which state to which, and why. Written for
 * every delivery, review, wallet and withdrawal state change.
 */
const auditLogSchema = new mongoose.Schema(
  {
    entityType: { type: String, required: true },
    entityId: { type: String, required: true },
    action: { type: String, required: true },
    fromStatus: { type: String, default: '' },
    toStatus: { type: String, default: '' },
    actorType: { type: String, enum: ['admin', 'delivery', 'seller', 'system'], required: true },
    actorId: { type: String, default: '' },
    actorName: { type: String, default: '' },
    reason: { type: String, default: '' },
    meta: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

auditLogSchema.index({ entityType: 1, entityId: 1, createdAt: -1 });

module.exports = mongoose.model('AuditLog', auditLogSchema);
