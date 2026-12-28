import mongoose from 'mongoose';
import {
  BOOKING_PAYMENT_STATUSES,
  BOOKING_STATUSES,
  ROLES,
  canTransitionBookingStatus,
} from '../../constants/enums.js';
import {
  isAlignedEndTime,
  isAlignedStartTime,
  isSameDayWindowValid,
  isValidDateString,
} from '../../utils/timeValidators.js';

const paiseField = (required = false, defaultValue = 0) => ({
  type: Number,
  required,
  ...(required ? {} : { default: defaultValue }),
  min: 0,
  validate: {
    validator: Number.isInteger,
    message: 'Monetary amount must be an integer (paise)',
  },
});

const statusHistoryEntrySchema = new mongoose.Schema(
  {
    from: { type: String, enum: [null, ...BOOKING_STATUSES], default: null },
    to: { type: String, enum: BOOKING_STATUSES, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reason: { type: String, trim: true, maxlength: 300, default: '' },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const bookingSchema = new mongoose.Schema(
  {
    bookingCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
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
    ownerProfileId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OwnerProfile',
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
    pricingSnapshot: {
      baseAmountPaise: paiseField(true),
      taxAmountPaise: paiseField(false, 0),
      platformFeePaise: paiseField(false, 0),
      discountAmountPaise: paiseField(false, 0),
      totalAmountPaise: paiseField(true),
      ownerNetPaise: paiseField(true),
      currency: {
        type: String,
        trim: true,
        uppercase: true,
        default: 'INR',
      },
    },
    status: {
      type: String,
      enum: BOOKING_STATUSES,
      default: 'pending_payment',
      required: true,
    },
    paymentStatus: {
      type: String,
      enum: BOOKING_PAYMENT_STATUSES,
      default: 'pending',
      required: true,
    },
    holdExpiresAt: {
      type: Date,
      default: null,
    },
    cancellation: {
      cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      cancelledByRole: { type: String, enum: [null, ...ROLES, 'system'], default: null },
      reason: { type: String, trim: true, maxlength: 500, default: '' },
      cancelledAt: { type: Date, default: null },
      refundableAmountPaise: paiseField(false, 0),
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 300,
      default: '',
    },
    statusHistory: {
      type: [statusHistoryEntrySchema],
      default: [],
    },
  },
  {
    timestamps: true,
  },
);

bookingSchema.pre('validate', function validateBookingWindow(next) {
  if (!isSameDayWindowValid(this.startTime, this.endTime)) {
    return next(
      new Error(
        `Invalid booking window (${this.startTime}–${this.endTime}): must be same-day and 30-min aligned (H-1/H-2)`,
      ),
    );
  }
  if (this.startAt && this.endAt && this.startAt >= this.endAt) {
    return next(new Error('startAt must be earlier than endAt'));
  }
  return next();
});

bookingSchema.methods.canTransitionTo = function canTransitionTo(nextStatus) {
  return canTransitionBookingStatus(this.status, nextStatus);
};

bookingSchema.methods.applyStatusTransition = function applyStatusTransition(
  nextStatus,
  { by = null, reason = '' } = {},
) {
  if (!canTransitionBookingStatus(this.status, nextStatus)) {
    throw new Error(`Invalid booking status transition: ${this.status} -> ${nextStatus}`);
  }
  const previous = this.status;
  this.status = nextStatus;
  this.statusHistory.push({ from: previous, to: nextStatus, by, reason, at: new Date() });
};

bookingSchema.index({ status: 1, holdExpiresAt: 1 });
bookingSchema.index({ ownerUserId: 1, startAt: -1 });
bookingSchema.index({ ownerProfileId: 1, createdAt: -1 });
bookingSchema.index({ userId: 1, createdAt: -1 });
bookingSchema.index({ turfId: 1, date: 1, status: 1 });

export const Booking = mongoose.models.Booking || mongoose.model('Booking', bookingSchema);
export default Booking;
