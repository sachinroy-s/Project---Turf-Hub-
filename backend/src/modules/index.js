import { User } from './users/user.model.js';
import { Wishlist } from './users/wishlist.model.js';
import { Session } from './auth/session.model.js';
import { OwnerProfile } from './owners/ownerProfile.model.js';
import { Category } from './categories/category.model.js';
import { Turf } from './turfs/turf.model.js';
import { TurfDayLock } from './availability/turfDayLock.model.js';
import { Availability } from './availability/availability.model.js';
import { Booking } from './bookings/booking.model.js';
import { SlotAllocation } from './bookings/slotAllocation.model.js';
import { Payment } from './payments/payment.model.js';
import { Refund } from './payments/refund.model.js';
import { WebhookEvent } from './payments/webhookEvent.model.js';
import { Settlement } from './settlements/settlement.model.js';
import { Review } from './reviews/review.model.js';
import { Notification } from './notifications/notification.model.js';
import { SupportTicket } from './support/supportTicket.model.js';
import { SupportMessage } from './support/supportMessage.model.js';
import { AuditLog } from './admin/auditLog.model.js';
import { PlatformSetting } from './admin/platformSetting.model.js';
import { JobLock } from './admin/jobLock.model.js';

export const MODELS = Object.freeze({
  User,
  Session,
  OwnerProfile,
  Category,
  Turf,
  TurfDayLock,
  Availability,
  Booking,
  SlotAllocation,
  Payment,
  Refund,
  WebhookEvent,
  Settlement,
  Review,
  Wishlist,
  Notification,
  SupportTicket,
  SupportMessage,
  AuditLog,
  PlatformSetting,
  JobLock,
});

export async function initAllModelIndexes() {
  await Promise.all(Object.values(MODELS).map((model) => model.init()));
}

export {
  User,
  Session,
  OwnerProfile,
  Category,
  Turf,
  TurfDayLock,
  Availability,
  Booking,
  SlotAllocation,
  Payment,
  Refund,
  WebhookEvent,
  Settlement,
  Review,
  Wishlist,
  Notification,
  SupportTicket,
  SupportMessage,
  AuditLog,
  PlatformSetting,
  JobLock,
};
