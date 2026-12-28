import mongoose from 'mongoose';
import { SETTLEMENT_STATUSES } from '../../constants/enums.js';

const paiseInt = (required = true) => ({
  type: Number,
  required,
  ...(required ? {} : { default: 0 }),
  min: 0,
  validate: {
    validator: Number.isInteger,
    message: 'Monetary amount must be an integer (paise)',
  },
});

/**
 * Multi-vendor financial settlement ledger (P0-5).
 * Separates gross booking value, platform fee, tax, refunds, and owner net payable.
 */
const settlementSchema = new mongoose.Schema(
  {
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      required: true,
      unique: true,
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
    grossPaise: paiseInt(true),
    platformFeePaise: paiseInt(false),
    taxPaise: paiseInt(false),
    refundedPaise: paiseInt(false),
    netPayablePaise: {
      type: Number,
      required: true,
      validate: {
        validator: Number.isInteger,
        message: 'netPayablePaise must be an integer (paise)',
      },
    },
    currency: {
      type: String,
      trim: true,
      uppercase: true,
      default: 'INR',
    },
    status: {
      type: String,
      enum: SETTLEMENT_STATUSES,
      default: 'pending',
      required: true,
    },
    payoutReference: {
      type: String,
      trim: true,
      maxlength: 120,
      default: '',
    },
    settledAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

settlementSchema.index({ ownerUserId: 1, status: 1, createdAt: -1 });
settlementSchema.index({ ownerProfileId: 1, status: 1 });

export const Settlement =
  mongoose.models.Settlement || mongoose.model('Settlement', settlementSchema);
export default Settlement;
