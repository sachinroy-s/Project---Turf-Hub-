import mongoose from 'mongoose';
import {
  ALLOCATION_TICK_MINUTES,
  SLOT_ALLOCATION_HOLDER_TYPES,
} from '../../constants/enums.js';

/**
 * Discrete 30-minute UTC slot lock rows (P0-1 / H-2).
 * Unique compound index { turfId: 1, tickStartAt: 1 } mathematically prevents
 * overlapping bookings or booking-vs-availability-block races at the DB layer.
 */
const slotAllocationSchema = new mongoose.Schema(
  {
    turfId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Turf',
      required: true,
    },
    tickStartAt: {
      type: Date,
      required: true,
      validate: {
        validator(value) {
          if (!(value instanceof Date) || Number.isNaN(value.getTime())) return false;
          return (
            value.getUTCSeconds() === 0 &&
            value.getUTCMilliseconds() === 0 &&
            value.getUTCMinutes() % ALLOCATION_TICK_MINUTES === 0
          );
        },
        message: 'tickStartAt must be aligned to an exact 30-minute UTC boundary (H-2)',
      },
    },
    holderType: {
      type: String,
      enum: SLOT_ALLOCATION_HOLDER_TYPES,
      required: true,
    },
    holderId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

slotAllocationSchema.index({ turfId: 1, tickStartAt: 1 }, { unique: true });
slotAllocationSchema.index({ holderType: 1, holderId: 1 });

export const SlotAllocation =
  mongoose.models.SlotAllocation || mongoose.model('SlotAllocation', slotAllocationSchema);
export default SlotAllocation;
