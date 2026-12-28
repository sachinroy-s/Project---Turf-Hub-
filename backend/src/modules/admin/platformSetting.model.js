import mongoose from 'mongoose';

/**
 * Singleton platform configuration document (key: 'global').
 * Drives fees, tax, hold TTL, advance window, and inventory-hoarding cap (P0-7).
 */
const platformSettingSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: 'global',
      enum: ['global'],
    },
    platformFeePercent: {
      type: Number,
      default: 5,
      min: 0,
      max: 30,
    },
    taxPercent: {
      type: Number,
      default: 0,
      min: 0,
      max: 28,
    },
    bookingHoldMinutes: {
      type: Number,
      default: 10,
      min: 5,
      max: 30,
      validate: {
        validator: Number.isInteger,
        message: 'bookingHoldMinutes must be an integer',
      },
    },
    maxAdvanceBookingDays: {
      type: Number,
      default: 30,
      min: 1,
      max: 90,
      validate: {
        validator: Number.isInteger,
        message: 'maxAdvanceBookingDays must be an integer',
      },
    },
    maxActiveHoldsPerUser: {
      type: Number,
      default: 2,
      min: 1,
      max: 10,
      validate: {
        validator: Number.isInteger,
        message: 'maxActiveHoldsPerUser must be an integer',
      },
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

export const PlatformSetting =
  mongoose.models.PlatformSetting || mongoose.model('PlatformSetting', platformSettingSchema);
export default PlatformSetting;
