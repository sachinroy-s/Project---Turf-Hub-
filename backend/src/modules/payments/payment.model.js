import mongoose from 'mongoose';
import {
  ACTIVE_PAYMENT_STATUSES,
  PAYMENT_PROVIDERS,
  PAYMENT_STATUSES,
  canTransitionPaymentStatus,
} from '../../constants/enums.js';

/**
 * Payment order/charge record (H-3).
 * Partial unique index on { bookingId: 1 } prevents two active Razorpay orders
 * for the same booking while allowing clean retry after a 'failed' payment.
 */
const paymentSchema = new mongoose.Schema(
  {
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      required: true,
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
    provider: {
      type: String,
      enum: PAYMENT_PROVIDERS,
      default: 'razorpay',
      required: true,
    },
    amountPaise: {
      type: Number,
      required: true,
      min: 100,
      validate: {
        validator: Number.isInteger,
        message: 'amountPaise must be an integer',
      },
    },
    currency: {
      type: String,
      trim: true,
      uppercase: true,
      default: 'INR',
    },
    providerOrderId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    providerPaymentId: {
      type: String,
      trim: true,
      default: undefined,
    },
    providerSignature: {
      type: String,
      select: false,
      default: undefined,
    },
    status: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: 'created',
      required: true,
    },
    failureReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    idempotencyKey: {
      type: String,
      trim: true,
      maxlength: 120,
      default: undefined,
    },
    paidAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

paymentSchema.methods.canTransitionTo = function canTransitionTo(nextStatus) {
  return canTransitionPaymentStatus(this.status, nextStatus);
};

paymentSchema.index({ providerPaymentId: 1 }, { unique: true, sparse: true });
paymentSchema.index(
  { bookingId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ACTIVE_PAYMENT_STATUSES } },
  },
);
paymentSchema.index({ bookingId: 1, createdAt: -1 });
paymentSchema.index({ userId: 1, createdAt: -1 });

export const Payment = mongoose.models.Payment || mongoose.model('Payment', paymentSchema);
export default Payment;
