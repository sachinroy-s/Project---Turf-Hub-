import mongoose from 'mongoose';
import { isValidDateString } from '../../utils/timeValidators.js';

/**
 * Atomic per-(turfId, date) optimistic lock document (P0-1).
 * Both booking creation and availability blocking increment `version`
 * inside a MongoDB transaction to eliminate snapshot-isolation write skew.
 */
const turfDayLockSchema = new mongoose.Schema(
  {
    turfId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Turf',
      required: true,
    },
    date: {
      type: String,
      required: true,
      validate: {
        validator: isValidDateString,
        message: 'date must be a valid YYYY-MM-DD string',
      },
    },
    version: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
  },
);

turfDayLockSchema.index({ turfId: 1, date: 1 }, { unique: true });

export const TurfDayLock =
  mongoose.models.TurfDayLock || mongoose.model('TurfDayLock', turfDayLockSchema);
export default TurfDayLock;
