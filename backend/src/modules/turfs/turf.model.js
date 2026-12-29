import mongoose from 'mongoose';
import {
  SLOT_DURATIONS_MINUTES,
  SURFACE_TYPES,
  TURF_APPROVAL_STATUSES,
} from '../../constants/enums.js';
import {
  HH_MM_REGEX,
  isAlignedEndTime,
  isAlignedStartTime,
  isSameDayWindowValid,
  isValidTimeZone,
  timeToMinutes,
} from '../../utils/timeValidators.js';

const turfImageSchema = new mongoose.Schema(
  {
    url: { type: String, required: true, trim: true },
    publicId: { type: String, required: true, trim: true },
    isPrimary: { type: Boolean, default: false },
    order: { type: Number, default: 0, min: 0 },
  },
  { _id: true },
);

const peakHourWindowSchema = new mongoose.Schema(
  {
    startTime: {
      type: String,
      required: true,
      match: [HH_MM_REGEX, 'Peak startTime must be HH:mm'],
    },
    endTime: {
      type: String,
      required: true,
      match: [HH_MM_REGEX, 'Peak endTime must be HH:mm'],
    },
  },
  { _id: false },
);

const dayScheduleSchema = new mongoose.Schema(
  {
    dayOfWeek: {
      type: Number,
      required: true,
      min: 0,
      max: 6,
    },
    isOpen: {
      type: Boolean,
      default: true,
    },
    openTime: {
      type: String,
      required: true,
      validate: {
        validator: isAlignedStartTime,
        message: 'openTime must be aligned to :00 or :30 (00:00–23:30) per H-2',
      },
    },
    closeTime: {
      type: String,
      required: true,
      validate: {
        validator: isAlignedEndTime,
        message: 'closeTime must be aligned to :00 or :30 (00:30–24:00) per H-2',
      },
    },
  },
  { _id: false },
);

const turfSchema = new mongoose.Schema(
  {
    ownerUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    ownerProfileId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OwnerProfile',
      required: true,
    },
    name: {
      type: String,
      required: [true, 'Turf name is required'],
      trim: true,
      minlength: [3, 'Turf name must be at least 3 characters'],
      maxlength: [120, 'Turf name must not exceed 120 characters'],
    },
    slug: {
      type: String,
      required: [true, 'Turf slug is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase kebab-case'],
    },
    description: {
      type: String,
      required: [true, 'Description is required'],
      trim: true,
      maxlength: 2000,
    },
    categories: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Category' }],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length >= 1,
        message: 'At least one sports category is required',
      },
    },
    surfaceType: {
      type: String,
      enum: SURFACE_TYPES,
      required: true,
    },
    dimensions: {
      type: String,
      trim: true,
      maxlength: 60,
      default: '',
    },
    location: {
      address: { type: String, required: true, trim: true, maxlength: 300 },
      city: { type: String, required: true, trim: true, maxlength: 80 },
      state: { type: String, required: true, trim: true, maxlength: 80 },
      postalCode: { type: String, required: true, trim: true, maxlength: 20 },
      country: { type: String, trim: true, default: 'India' },
      timezone: {
        type: String,
        trim: true,
        default: 'Asia/Kolkata',
        validate: {
          validator: isValidTimeZone,
          message: 'Invalid IANA timezone',
        },
      },
      geo: {
        type: {
          type: String,
          enum: ['Point'],
          default: 'Point',
        },
        coordinates: {
          type: [Number],
          required: true,
          validate: {
            validator: (coords) =>
              Array.isArray(coords) &&
              coords.length === 2 &&
              coords[0] >= -180 &&
              coords[0] <= 180 &&
              coords[1] >= -90 &&
              coords[1] <= 90,
            message: 'geo.coordinates must be [longitude, latitude] within valid bounds',
          },
        },
      },
    },
    images: {
      type: [turfImageSchema],
      default: [],
    },
    amenities: {
      type: [{ type: String, trim: true }],
      default: [],
    },
    pricing: {
      basePricePerSlotPaise: {
        type: Number,
        required: true,
        min: [100, 'Base price must be at least 100 paise'],
        validate: {
          validator: Number.isInteger,
          message: 'basePricePerSlotPaise must be an integer',
        },
      },
      weekendPricePerSlotPaise: {
        type: Number,
        min: 100,
        validate: {
          validator: (v) => v == null || Number.isInteger(v),
          message: 'weekendPricePerSlotPaise must be an integer',
        },
      },
      peakHourPricePerSlotPaise: {
        type: Number,
        min: 100,
        validate: {
          validator: (v) => v == null || Number.isInteger(v),
          message: 'peakHourPricePerSlotPaise must be an integer',
        },
      },
      peakHours: {
        type: [peakHourWindowSchema],
        default: [],
      },
      currency: {
        type: String,
        trim: true,
        uppercase: true,
        default: 'INR',
      },
    },
    operatingHours: {
      slotDurationMinutes: {
        type: Number,
        enum: SLOT_DURATIONS_MINUTES,
        default: 60,
        required: true,
      },
      schedule: {
        type: [dayScheduleSchema],
        required: true,
        validate: {
          validator: (arr) => Array.isArray(arr) && arr.length >= 1,
          message: 'Operating schedule must include at least one day entry',
        },
      },
    },
    cancellationPolicy: {
      freeCancelHoursBefore: { type: Number, default: 24, min: 0 },
      partialRefundPercent: { type: Number, default: 50, min: 0, max: 100 },
      noRefundHoursBefore: { type: Number, default: 6, min: 0 },
    },
    approvalStatus: {
      type: String,
      enum: TURF_APPROVAL_STATUSES,
      default: 'pending',
      required: true,
    },
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    isFeatured: {
      type: Boolean,
      default: false,
    },
    ratingAverage: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
    },
    ratingCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    approvedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

/**
 * Enforce H-1 (same-day windows) and H-2 (window >= slotDurationMinutes) on save/validate.
 */
turfSchema.pre('validate', function validateOperatingSchedule(next) {
  const slotDuration = this.operatingHours?.slotDurationMinutes ?? 60;
  const schedule = this.operatingHours?.schedule ?? [];
  const seenDays = new Set();

  for (const entry of schedule) {
    if (seenDays.has(entry.dayOfWeek)) {
      return next(new Error(`Duplicate dayOfWeek ${entry.dayOfWeek} in operatingHours.schedule`));
    }
    seenDays.add(entry.dayOfWeek);

    if (!entry.isOpen) continue;

    if (!isSameDayWindowValid(entry.openTime, entry.closeTime)) {
      return next(
        new Error(
          `Invalid operating window (${entry.openTime}–${entry.closeTime}) for day ${entry.dayOfWeek}: must be same-day (openTime < closeTime) and 30-min aligned`,
        ),
      );
    }

    const openSpanMinutes = timeToMinutes(entry.closeTime) - timeToMinutes(entry.openTime);
    if (openSpanMinutes < slotDuration) {
      return next(
        new Error(
          `Operating window (${openSpanMinutes} min) on day ${entry.dayOfWeek} is shorter than slotDurationMinutes (${slotDuration} min)`,
        ),
      );
    }
  }

  return next();
});

turfSchema.index({ ownerUserId: 1, approvalStatus: 1, isActive: 1 });
turfSchema.index({ ownerProfileId: 1 });
turfSchema.index({
  approvalStatus: 1,
  isActive: 1,
  'location.city': 1,
  'pricing.basePricePerSlotPaise': 1,
});
turfSchema.index({ categories: 1, approvalStatus: 1, isActive: 1 });
turfSchema.index({ 'location.geo': '2dsphere' });
turfSchema.index({
  name: 'text',
  description: 'text',
  'location.city': 'text',
  'location.address': 'text',
});

export const Turf = mongoose.models.Turf || mongoose.model('Turf', turfSchema);
export default Turf;
