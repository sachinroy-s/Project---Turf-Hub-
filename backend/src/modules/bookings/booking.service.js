import crypto from 'node:crypto';
import { Booking } from './booking.model.js';
import { PlatformSetting } from '../admin/platformSetting.model.js';
import { resolveSlotPricePaise } from '../availability/availability.service.js';
import { parsePagination } from '../../utils/pagination.js';
import { buildPaginationMeta } from '../../utils/ApiResponse.js';
import { ApiError } from '../../utils/ApiError.js';
import { timeToMinutes } from '../../utils/timeValidators.js';
import {
  diffDaysBetweenDateStrings,
  getDayOfWeek,
  getLocalTodayString,
  localDateTimeToUtc,
  minutesToTime,
} from '../../utils/timezone.js';

export const MAX_BOOKING_DURATION_MINUTES = 240;

export function generateBookingCode(dateStr) {
  const compact = dateStr.replace(/-/g, '');
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `AR-${compact}-${suffix}`;
}

export async function getPlatformSettings() {
  const setting = await PlatformSetting.findOne({ key: 'global' }).lean();
  return (
    setting || {
      platformFeePercent: 5,
      taxPercent: 0,
      bookingHoldMinutes: 10,
      maxAdvanceBookingDays: 30,
      maxActiveHoldsPerUser: 2,
    }
  );
}

/**
 * Pure server-side pricing calculator (all integer paise).
 */
export function calculateBookingPrice(turf, date, startTime, endTime, settings) {
  const startMins = timeToMinutes(startTime);
  const endMins = timeToMinutes(endTime);
  const slotDuration = turf.operatingHours.slotDurationMinutes;

  let baseAmountPaise = 0;
  for (let m = startMins; m < endMins; m += slotDuration) {
    const slotStart = minutesToTime(m);
    const remaining = Math.min(slotDuration, endMins - m);
    const unitPrice = resolveSlotPricePaise(turf, date, slotStart);
    baseAmountPaise += Math.round((unitPrice * remaining) / slotDuration);
  }

  const platformFeePaise = Math.round((baseAmountPaise * (settings.platformFeePercent || 0)) / 100);
  const taxAmountPaise = Math.round((baseAmountPaise * (settings.taxPercent || 0)) / 100);
  const discountAmountPaise = 0;
  const totalAmountPaise = baseAmountPaise + taxAmountPaise - discountAmountPaise;
  const ownerNetPaise = Math.max(0, baseAmountPaise - platformFeePaise);

  return {
    baseAmountPaise,
    taxAmountPaise,
    platformFeePaise,
    discountAmountPaise,
    totalAmountPaise,
    ownerNetPaise,
    currency: turf.pricing.currency || 'INR',
  };
}

/**
 * Evaluates policy-based refund amount in integer paise.
 * Owner emergency cancel & Admin cancel ALWAYS refund 100% of paid amount (P1-2).
 */
export function calculateRefundAmountPaise(booking, turf, cancelledByRole, now = new Date()) {
  if (booking.paymentStatus !== 'paid') {
    return 0;
  }
  const paidTotal = booking.pricingSnapshot.totalAmountPaise;
  if (cancelledByRole === 'owner' || cancelledByRole === 'admin') {
    return paidTotal;
  }

  const hoursBefore = (booking.startAt.getTime() - now.getTime()) / (60 * 60 * 1000);
  const policy = turf.cancellationPolicy || {};
  const freeHours = policy.freeCancelHoursBefore ?? 24;
  const noRefundHours = policy.noRefundHoursBefore ?? 6;
  const partialPct = policy.partialRefundPercent ?? 50;

  if (hoursBefore >= freeHours) return paidTotal;
  if (hoursBefore >= noRefundHours) return Math.round((paidTotal * partialPct) / 100);
  return 0;
}

/**
 * Validates booking slot against turf status, timezone date bounds, and operating hours.
 */
export function validateSlotAgainstTurf(turf, { date, startTime, endTime }, settings, now = new Date()) {
  const tz = turf.location.timezone || 'Asia/Kolkata';
  const todayLocal = getLocalTodayString(tz, now);
  const dayDiff = diffDaysBetweenDateStrings(todayLocal, date);

  if (dayDiff < 0) {
    throw ApiError.badRequest('Cannot book a slot in the past', undefined, 'PAST_DATE');
  }
  if (dayDiff > settings.maxAdvanceBookingDays) {
    throw ApiError.badRequest(
      `Bookings are only allowed up to ${settings.maxAdvanceBookingDays} days in advance`,
      undefined,
      'DATE_OUT_OF_RANGE',
    );
  }

  const dow = getDayOfWeek(date);
  const daySchedule = turf.operatingHours.schedule.find((d) => d.dayOfWeek === dow);
  if (!daySchedule || !daySchedule.isOpen) {
    throw ApiError.badRequest('Turf is closed on the selected date', undefined, 'TURF_CLOSED');
  }

  const openMins = timeToMinutes(daySchedule.openTime);
  const closeMins = timeToMinutes(daySchedule.closeTime);
  const startMins = timeToMinutes(startTime);
  const endMins = timeToMinutes(endTime);

  if (startMins < openMins || endMins > closeMins) {
    throw ApiError.badRequest(
      `Selected slot must fall within operating hours (${daySchedule.openTime}–${daySchedule.closeTime})`,
      undefined,
      'OUTSIDE_OPERATING_HOURS',
    );
  }

  const slotDuration = turf.operatingHours.slotDurationMinutes;
  const durationMins = endMins - startMins;
  if ((startMins - openMins) % slotDuration !== 0) {
    throw ApiError.badRequest(
      `Start time must align with the turf's ${slotDuration}-minute slot grid starting at ${daySchedule.openTime}`,
      undefined,
      'OFF_GRID_SLOT',
    );
  }
  if (durationMins < slotDuration || durationMins % slotDuration !== 0) {
    throw ApiError.badRequest(
      `Selected duration must be a positive multiple of ${slotDuration} minutes`,
      undefined,
      'INVALID_SLOT_DURATION',
    );
  }
  if (durationMins > MAX_BOOKING_DURATION_MINUTES) {
    throw ApiError.badRequest(
      `Maximum booking duration is ${MAX_BOOKING_DURATION_MINUTES} minutes`,
      undefined,
      'MAX_DURATION_EXCEEDED',
    );
  }

  const startAt = localDateTimeToUtc(date, startTime, tz);
  const endAt = localDateTimeToUtc(date, endTime, tz);
  if (startAt <= now) {
    throw ApiError.badRequest('Cannot book a slot that has already started', undefined, 'PAST_SLOT');
  }

  return { startAt, endAt, timezone: tz };
}

export function createBookingService() {
  return {
    async listForCustomer(userId, query = {}) {
      const { page, limit, skip } = parsePagination(query);
      const filter = { userId };
      if (query.status) filter.status = query.status;

      const [bookings, total] = await Promise.all([
        Booking.find(filter)
          .populate('turfId', 'name slug location.city images')
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit),
        Booking.countDocuments(filter),
      ]);

      return { bookings, meta: buildPaginationMeta({ page, limit, total }) };
    },

    async getByIdForViewer(id, viewer) {
      const booking = await Booking.findById(id)
        .populate('turfId', 'name slug location images cancellationPolicy')
        .populate('userId', 'name email phone');

      if (!booking) {
        throw ApiError.notFound('Booking not found', 'BOOKING_NOT_FOUND');
      }

      const viewerId = viewer._id.toString();
      const isCustomer = booking.userId._id.toString() === viewerId;
      const isOwner = booking.ownerUserId.toString() === viewerId;
      const isAdmin = viewer.role === 'admin';

      if (!isCustomer && !isOwner && !isAdmin) {
        throw ApiError.forbidden('You do not have access to this booking', 'FORBIDDEN_BOOKING');
      }

      return { booking };
    },
  };
}
