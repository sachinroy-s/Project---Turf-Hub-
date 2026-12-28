import mongoose from 'mongoose';
import { REVIEW_MODERATION_STATUSES } from '../../constants/enums.js';

const reviewSchema = new mongoose.Schema(
  {
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      required: true,
      unique: true,
    },
    turfId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Turf',
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    ownerUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    rating: {
      type: Number,
      required: true,
      min: [1, 'Rating must be between 1 and 5'],
      max: [5, 'Rating must be between 1 and 5'],
      validate: {
        validator: Number.isInteger,
        message: 'Rating must be an integer between 1 and 5',
      },
    },
    comment: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: '',
    },
    ownerReply: {
      text: { type: String, trim: true, maxlength: 800, default: '' },
      repliedAt: { type: Date, default: null },
    },
    // M-2: Unique reporter IDs + materialized flagCount for fast moderation sorting
    flaggedBy: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      default: [],
    },
    flagCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    moderationStatus: {
      type: String,
      enum: REVIEW_MODERATION_STATUSES,
      default: 'published',
      required: true,
    },
    moderatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    moderationReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
  },
  {
    timestamps: true,
  },
);

/**
 * Keep flagCount synchronized with deduplicated flaggedBy on direct saves.
 */
reviewSchema.pre('validate', function syncFlagCount(next) {
  if (Array.isArray(this.flaggedBy)) {
    const uniqueIds = new Set(this.flaggedBy.map((id) => id.toString()));
    this.flagCount = uniqueIds.size;
  }
  return next();
});

/**
 * Atomic, idempotent review flag helper (M-2).
 * Uses $addToSet so flagging twice by the same user increments flagCount only once.
 */
reviewSchema.statics.addFlagByUser = async function addFlagByUser(reviewId, userId) {
  const updated = await this.findOneAndUpdate(
    { _id: reviewId, flaggedBy: { $ne: userId } },
    {
      $addToSet: { flaggedBy: userId },
      $inc: { flagCount: 1 },
      $set: { moderationStatus: 'flagged' },
    },
    { new: true },
  );
  if (updated) return { review: updated, added: true };
  const existing = await this.findById(reviewId);
  return { review: existing, added: false };
};

reviewSchema.index({ turfId: 1, moderationStatus: 1, createdAt: -1 });
reviewSchema.index({ moderationStatus: 1, flagCount: -1, createdAt: -1 });
reviewSchema.index({ userId: 1, createdAt: -1 });

export const Review = mongoose.models.Review || mongoose.model('Review', reviewSchema);
export default Review;
