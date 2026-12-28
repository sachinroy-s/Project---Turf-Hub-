/**
 * Centralized enums & state-machine transition maps for Arena Reserve (v2.1).
 * Single source of truth shared across Mongoose schemas and future services.
 */

export const ROLES = Object.freeze(['customer', 'owner', 'admin']);
export const USER_STATUSES = Object.freeze(['active', 'suspended']);

export const OWNER_VERIFICATION_STATUSES = Object.freeze([
  'not_submitted',
  'pending',
  'approved',
  'rejected',
]);

export const SURFACE_TYPES = Object.freeze([
  'artificial_grass',
  'natural_grass',
  'wooden',
  'synthetic',
  'clay',
  'concrete',
  'other',
]);

export const TURF_APPROVAL_STATUSES = Object.freeze([
  'draft',
  'pending',
  'approved',
  'rejected',
  'suspended',
]);

export const SLOT_DURATIONS_MINUTES = Object.freeze([30, 60, 90, 120]);
export const ALLOCATION_TICK_MINUTES = 30;

export const AVAILABILITY_BLOCK_TYPES = Object.freeze([
  'blocked',
  'maintenance',
  'offline_booking',
]);

export const SLOT_ALLOCATION_HOLDER_TYPES = Object.freeze(['booking', 'availability']);

export const BOOKING_STATUSES = Object.freeze([
  'pending_payment',
  'confirmed',
  'checked_in',
  'completed',
  'cancelled',
  'expired',
  'no_show',
  'payment_failed',
]);

export const BOOKING_PAYMENT_STATUSES = Object.freeze([
  'pending',
  'paid',
  'failed',
  'refund_pending',
  'partially_refunded',
  'refunded',
]);

/**
 * Approved Booking State Machine transitions (v2.1 Section 4.3).
 */
export const BOOKING_ALLOWED_TRANSITIONS = Object.freeze({
  pending_payment: Object.freeze(['confirmed', 'payment_failed', 'expired', 'cancelled']),
  confirmed: Object.freeze(['checked_in', 'completed', 'no_show', 'cancelled']),
  checked_in: Object.freeze(['completed']),
  completed: Object.freeze([]),
  cancelled: Object.freeze([]),
  expired: Object.freeze([]),
  no_show: Object.freeze([]),
  payment_failed: Object.freeze([]),
});

export function canTransitionBookingStatus(fromStatus, toStatus) {
  const allowed = BOOKING_ALLOWED_TRANSITIONS[fromStatus];
  return Array.isArray(allowed) && allowed.includes(toStatus);
}

/**
 * Unified Payment State Machine (v2.1 Section 4.4 / H-3).
 */
export const PAYMENT_PROVIDERS = Object.freeze(['razorpay']);
export const PAYMENT_STATUSES = Object.freeze(['created', 'authorized', 'captured', 'failed']);
export const ACTIVE_PAYMENT_STATUSES = Object.freeze(['created', 'authorized', 'captured']);

export const PAYMENT_ALLOWED_TRANSITIONS = Object.freeze({
  created: Object.freeze(['authorized', 'captured', 'failed']),
  authorized: Object.freeze(['captured', 'failed']),
  captured: Object.freeze([]),
  failed: Object.freeze([]),
});

export function canTransitionPaymentStatus(fromStatus, toStatus) {
  const allowed = PAYMENT_ALLOWED_TRANSITIONS[fromStatus];
  return Array.isArray(allowed) && allowed.includes(toStatus);
}

/**
 * Dedicated Refund Ledger State Machine (v2.1 Section 4.4).
 */
export const REFUND_STATUSES = Object.freeze(['pending', 'processed', 'failed']);
export const REFUND_ALLOWED_TRANSITIONS = Object.freeze({
  pending: Object.freeze(['processed', 'failed']),
  failed: Object.freeze(['pending', 'processed']),
  processed: Object.freeze([]),
});

export const WEBHOOK_EVENT_STATUSES = Object.freeze(['received', 'processed', 'failed']);

export const SETTLEMENT_STATUSES = Object.freeze(['pending', 'ready', 'paid', 'clawback']);

export const REVIEW_MODERATION_STATUSES = Object.freeze(['published', 'flagged', 'hidden']);

export const NOTIFICATION_TYPES = Object.freeze([
  'booking_confirmed',
  'booking_cancelled',
  'payment_succeeded',
  'payment_failed',
  'refund_processed',
  'owner_approved',
  'owner_rejected',
  'turf_approved',
  'turf_rejected',
  'review_received',
  'support_update',
  'system',
]);

export const EMAIL_STATUSES = Object.freeze(['not_required', 'pending', 'sent', 'failed']);

export const SUPPORT_USER_ROLES = Object.freeze(['customer', 'owner']);
export const SUPPORT_SENDER_ROLES = Object.freeze(['customer', 'owner', 'admin']);
export const SUPPORT_CATEGORIES = Object.freeze([
  'booking',
  'payment',
  'refund',
  'turf_issue',
  'account',
  'other',
]);
export const SUPPORT_PRIORITIES = Object.freeze(['low', 'medium', 'high']);
export const SUPPORT_STATUSES = Object.freeze(['open', 'in_progress', 'resolved', 'closed']);

export const AUDIT_TARGET_TYPES = Object.freeze([
  'User',
  'OwnerProfile',
  'Turf',
  'Booking',
  'Payment',
  'Refund',
  'Settlement',
  'Review',
  'Category',
  'SupportTicket',
  'PlatformSetting',
]);
