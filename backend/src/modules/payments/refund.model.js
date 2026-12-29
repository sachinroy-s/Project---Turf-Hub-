import mongoose from 'mongoose';
import { REFUND_STATUSES } from '../../constants/enums.js';

/**
 * Dedicated Refund Ledger supporting partial/full refunds and retries (P0-2).
 */
const refundSchema = new mongoose.Schema(
  {
    paymentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Payment',
      required: true,
    },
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
    amountPaise: {
      type: Number,
      required: true,
      min: 1,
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
    providerRefundId: {
      type: String,
      trim: true,
      default: undefined,
    },
    failedProviderRefundIds: {
      type: [String],
      default: [],
    },
    status: {
      type: String,
      enum: REFUND_STATUSES,
      default: 'pending',
      required: true,
    },
    reason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    initiatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    retryCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    idempotencyAttempt: {
      type: Number,
      default: 1,
      min: 1,
    },
    idempotencyKey: {
      type: String,
      trim: true,
      maxlength: 120,
      default: undefined,
    },
    lastError: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    processedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

refundSchema.index({ providerRefundId: 1 }, { unique: true, sparse: true });
refundSchema.index({ status: 1, updatedAt: 1 });
refundSchema.index({ bookingId: 1 });
refundSchema.index({ paymentId: 1 });

export const Refund = mongoose.models.Refund || mongoose.model('Refund', refundSchema);
export default Refund;
