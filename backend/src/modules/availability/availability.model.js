import mongoose from 'mongoose';
import { AVAILABILITY_BLOCK_TYPES } from '../../constants/enums.js';
import {
  isAlignedEndTime,
  isAlignedStartTime,
  isSameDayWindowValid,
  isValidDateString,
} from '../../utils/timeValidators.js';

/**
 * Owner-blocked, maintenance, or offline-booking windows.
 * Open slots are computed deterministically from Turf.operatingHours minus
 * Availability blocks and active Booking records (via SlotAllocation).
 */
const availabilitySchema = new mongoose.Schema(
  {
    turfId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Turf',
      required: true,
    },
    ownerUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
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
    startTime: {
      type: String,
      required: true,
      validate: {
        validator: isAlignedStartTime,
        message: 'startTime must be aligned to :00 or :30 per H-2',
      },
    },
    endTime: {
      type: String,
      required: true,
      validate: {
        validator: isAlignedEndTime,
        message: 'endTime must be aligned to :00 or :30 (or 24:00) per H-2',
      },
    },
    startAt: {
      type: Date,
      required: true,
    },
    endAt: {
      type: Date,
      required: true,
    },
    type: {
      type: String,
      enum: AVAILABILITY_BLOCK_TYPES,
      default: 'blocked',
      required: true,
    },
    reason: {
      type: String,
      trim: true,
      maxlength: 250,
      default: '',
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

availabilitySchema.pre('validate', function validateBlockWindow(next) {
  if (!isSameDayWindowValid(this.startTime, this.endTime)) {
    return next(
      new Error(
        `Invalid block window (${this.startTime}–${this.endTime}): must be same-day and 30-min aligned`,
      ),
    );
  }
  if (this.startAt && this.endAt && this.startAt >= this.endAt) {
    return next(new Error('startAt must be earlier than endAt'));
  }
  return next();
});

availabilitySchema.index({ turfId: 1, startAt: 1, endAt: 1 });
availabilitySchema.index({ turfId: 1, date: 1 });

export const Availability =
  mongoose.models.Availability || mongoose.model('Availability', availabilitySchema);
export default Availability;
