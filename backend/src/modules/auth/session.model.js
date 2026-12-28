import mongoose from 'mongoose';

/**
 * Multi-device refresh token sessions with familyId reuse detection (P0-6).
 * M-1: TTL index on expiresAt is for background storage cleanup ONLY;
 * auth refresh queries MUST explicitly check revokedAt === null && expiresAt > now.
 */
const sessionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      select: false,
    },
    familyId: {
      type: String,
      required: true,
      trim: true,
    },
    deviceInfo: {
      type: String,
      trim: true,
      maxlength: 255,
      default: '',
    },
    ipAddress: {
      type: String,
      trim: true,
      maxlength: 64,
      default: '',
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    replacedByTokenHash: {
      type: String,
      select: false,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

sessionSchema.index({ userId: 1, revokedAt: 1 });
sessionSchema.index({ familyId: 1 });
// Background storage cleanup only (M-1 requires explicit runtime expiry check)
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

sessionSchema.statics.findActiveByTokenHash = function findActiveByTokenHash(tokenHash) {
  return this.findOne({
    tokenHash,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  });
};

export const Session = mongoose.models.Session || mongoose.model('Session', sessionSchema);
export default Session;
