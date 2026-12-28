import mongoose from 'mongoose';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_PRIORITIES,
  SUPPORT_STATUSES,
  SUPPORT_USER_ROLES,
} from '../../constants/enums.js';

/**
 * Support ticket header with unread tracking metadata (L-1).
 * Replies are stored in SupportMessage to avoid unbounded array growth.
 */
const supportTicketSchema = new mongoose.Schema(
  {
    ticketCode: {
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
    userRole: {
      type: String,
      enum: SUPPORT_USER_ROLES,
      required: true,
    },
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      default: null,
    },
    category: {
      type: String,
      enum: SUPPORT_CATEGORIES,
      required: true,
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 150,
    },
    priority: {
      type: String,
      enum: SUPPORT_PRIORITIES,
      default: 'medium',
      required: true,
    },
    status: {
      type: String,
      enum: SUPPORT_STATUSES,
      default: 'open',
      required: true,
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    // L-1: Unread indicators & last-message sort timestamp
    lastMessageAt: {
      type: Date,
      default: Date.now,
    },
    hasUnreadForUser: {
      type: Boolean,
      default: false,
    },
    hasUnreadForAdmin: {
      type: Boolean,
      default: true,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

supportTicketSchema.index({ userId: 1, lastMessageAt: -1 });
supportTicketSchema.index({ status: 1, priority: -1, lastMessageAt: -1 });
supportTicketSchema.index({ hasUnreadForAdmin: 1, status: 1 });

export const SupportTicket =
  mongoose.models.SupportTicket || mongoose.model('SupportTicket', supportTicketSchema);
export default SupportTicket;
