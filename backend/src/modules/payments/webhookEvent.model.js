import mongoose from 'mongoose';
import { PAYMENT_PROVIDERS, WEBHOOK_EVENT_STATUSES } from '../../constants/enums.js';

/**
 * Dedicated idempotent webhook event log (P0-2).
 * Handles duplicate events and out-of-order/commit-order races safely.
 */
const webhookEventSchema = new mongoose.Schema(
  {
    provider: {
      type: String,
      enum: PAYMENT_PROVIDERS,
      default: 'razorpay',
      required: true,
    },
    eventId: {
      type: String,
      required: true,
      trim: true,
    },
    eventType: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: WEBHOOK_EVENT_STATUSES,
      default: 'received',
      required: true,
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    error: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: '',
    },
    receivedAt: {
      type: Date,
      default: Date.now,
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

webhookEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });
webhookEventSchema.index({ status: 1, receivedAt: 1 });

export const WebhookEvent =
  mongoose.models.WebhookEvent || mongoose.model('WebhookEvent', webhookEventSchema);
export default WebhookEvent;
