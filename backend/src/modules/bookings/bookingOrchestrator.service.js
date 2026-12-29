import mongoose from 'mongoose';
import { Turf } from '../turfs/turf.model.js';
import { User } from '../users/user.model.js';
import { Booking } from './booking.model.js';
import { SlotAllocation } from './slotAllocation.model.js';
import { AuditLog } from '../admin/auditLog.model.js';
import { acquireTurfDayLock } from '../availability/availability.service.js';
import {
  calculateBookingPrice,
  calculateRefundAmountPaise,
  generateBookingCode,
  getPlatformSettings,
  validateSlotAgainstTurf,
} from './booking.service.js';
import { ApiError } from '../../utils/ApiError.js';
import { generateAllocationTicks } from '../../utils/timezone.js';

/**
 * Coordinates cross-module reservation flows in a strict DAG (P0-3).
 * Never lets bookings, payments, and availability import each other circularly.
 */
export function createBookingOrchestrator() {
  return {
    async quoteBooking({ turfId, date, startTime, endTime }, now = new Date()) {
      const turf = await Turf.findOne({ _id: turfId, approvalStatus: 'approved', isActive: true });
      if (!turf) throw ApiError.notFound('Turf not found', 'TURF_NOT_FOUND');

      const settings = await getPlatformSettings();
      const { startAt, endAt, timezone } = validateSlotAgainstTurf(
        turf,
        { date, startTime, endTime },
        settings,
        now,
      );
      const pricing = calculateBookingPrice(turf, date, startTime, endTime, settings);

      return {
        turfId: turf._id.toString(),
        date,
        startTime,
        endTime,
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        timezone,
        pricing,
        holdMinutes: settings.bookingHoldMinutes,
      };
    },

    async createBookingHold({ user, payload }, now = new Date()) {
      const turf = await Turf.findOne({
        _id: payload.turfId,
        approvalStatus: 'approved',
        isActive: true,
      });
      if (!turf) throw ApiError.notFound('Turf not found', 'TURF_NOT_FOUND');

      const settings = await getPlatformSettings();
      const { startAt, endAt } = validateSlotAgainstTurf(turf, payload, settings, now);
      const pricingSnapshot = calculateBookingPrice(
        turf,
        payload.date,
        payload.startTime,
        payload.endTime,
        settings,
      );
      const ticks = generateAllocationTicks(startAt, endAt);
      const holdExpiresAt = new Date(now.getTime() + settings.bookingHoldMinutes * 60 * 1000);

      const session = await mongoose.startSession();
      try {
        let createdBooking;
        await session.withTransaction(async () => {
          // 1. Serialize per-user hold creation first (consistent lock order: User -> TurfDayLock)
          await User.findOneAndUpdate(
            { _id: user._id },
            { $inc: { holdLockVersion: 1 } },
            { session },
          );

          // 2. Enforce maxActiveHoldsPerUser atomically inside the transaction (P0-7)
          const activeUserHolds = await Booking.countDocuments({
            userId: user._id,
            status: 'pending_payment',
            holdExpiresAt: { $gt: now },
          }).session(session);
          if (activeUserHolds >= settings.maxActiveHoldsPerUser) {
            throw ApiError.tooManyRequests(
              `You already have ${settings.maxActiveHoldsPerUser} active payment holds. Complete or cancel them first.`,
              'HOLD_LIMIT_EXCEEDED',
            );
          }

          // 3. Serialize per-(turfId, date) against bookings & availability blocks (P0-1)
          await acquireTurfDayLock(turf._id, payload.date, session);

          // 2. Lazily expire any stale pending_payment holds overlapping requested ticks
          const existingAllocs = await SlotAllocation.find({
            turfId: turf._id,
            tickStartAt: { $in: ticks },
          }).session(session);

          const overlappingBookingIds = existingAllocs
            .filter((a) => a.holderType === 'booking')
            .map((a) => a.holderId);
          if (overlappingBookingIds.length > 0) {
            const staleBookings = await Booking.find({
              _id: { $in: overlappingBookingIds },
              status: 'pending_payment',
              holdExpiresAt: { $lte: now },
            }).session(session);

            for (const stale of staleBookings) {
              stale.applyStatusTransition('expired', { reason: 'Hold expired lazily' });
              await stale.save({ session });
              await SlotAllocation.deleteMany({
                holderType: 'booking',
                holderId: stale._id,
              }).session(session);
            }
          }

          // 3. Create Booking record
          const [booking] = await Booking.create(
            [
              {
                bookingCode: generateBookingCode(payload.date),
                userId: user._id,
                turfId: turf._id,
                ownerUserId: turf.ownerUserId,
                ownerProfileId: turf.ownerProfileId,
                date: payload.date,
                startTime: payload.startTime,
                endTime: payload.endTime,
                startAt,
                endAt,
                pricingSnapshot,
                status: 'pending_payment',
                paymentStatus: 'pending',
                holdExpiresAt,
                notes: payload.notes || '',
                statusHistory: [{ from: null, to: 'pending_payment', by: user._id, at: now }],
              },
            ],
            { session },
          );

          // 4. Insert discrete 30-minute SlotAllocation ticks (unique index enforces zero overlap)
          await SlotAllocation.insertMany(
            ticks.map((tickStartAt) => ({
              turfId: turf._id,
              tickStartAt,
              holderType: 'booking',
              holderId: booking._id,
            })),
            { session, ordered: true },
          );

          createdBooking = booking;
        });

        return { booking: createdBooking };
      } catch (err) {
        // 11000 = unique SlotAllocation collision; 112 = WriteConflict exhausting retries
        if (err?.code === 11000 || err?.code === 112) {
          throw ApiError.conflict(
            'This slot was just reserved or blocked. Please pick another time.',
            'SLOT_ALREADY_RESERVED',
          );
        }
        throw err;
      } finally {
        await session.endSession();
      }
    },

    async cancelBooking({ bookingId, actor, reason }, now = new Date()) {
      const session = await mongoose.startSession();
      try {
        let updatedBooking;
        let refundableAmountPaise = 0;

        await session.withTransaction(async () => {
          const booking = await Booking.findById(bookingId).session(session);
          if (!booking) throw ApiError.notFound('Booking not found', 'BOOKING_NOT_FOUND');

          const isCustomer = booking.userId.equals(actor._id);
          const isOwner = actor.role === 'owner' && booking.ownerUserId.equals(actor._id);
          const isAdmin = actor.role === 'admin';

          if (!isCustomer && !isOwner && !isAdmin) {
            throw ApiError.forbidden('You cannot cancel this booking', 'FORBIDDEN_CANCEL');
          }

          if (!booking.canTransitionTo('cancelled')) {
            throw ApiError.conflict(
              `Booking in status '${booking.status}' cannot be cancelled`,
              'INVALID_STATUS_TRANSITION',
            );
          }

          const turf = await Turf.findById(booking.turfId).session(session);
          const actorRole = isAdmin ? 'admin' : isOwner ? 'owner' : 'customer';

          if (actorRole === 'customer' && booking.startAt <= now) {
            throw ApiError.conflict(
              'Cannot cancel a booking after its start time',
              'BOOKING_ALREADY_STARTED',
            );
          }
          if (actorRole === 'owner' && booking.endAt <= now) {
            throw ApiError.conflict(
              'Cannot cancel a booking after it has ended',
              'BOOKING_ALREADY_ENDED',
            );
          }

          refundableAmountPaise = calculateRefundAmountPaise(booking, turf, actorRole, now);

          booking.applyStatusTransition('cancelled', { by: actor._id, reason });
          booking.holdExpiresAt = null;
          booking.cancellation = {
            cancelledBy: actor._id,
            cancelledByRole: actorRole,
            reason,
            cancelledAt: now,
            refundableAmountPaise,
          };
          if (booking.paymentStatus === 'paid' && refundableAmountPaise > 0) {
            booking.paymentStatus = 'refund_pending';
          }
          await booking.save({ session });

          // Release slot ticks atomically
          await SlotAllocation.deleteMany({
            holderType: 'booking',
            holderId: booking._id,
          }).session(session);

          // Audit log for owner emergency cancels & admin cancels (P1-2)
          if (isOwner || isAdmin) {
            await AuditLog.create(
              [
                {
                  actorId: actor._id,
                  actorRole,
                  action: isOwner ? 'OWNER_EMERGENCY_CANCEL' : 'ADMIN_BOOKING_CANCEL',
                  targetType: 'Booking',
                  targetId: booking._id,
                  metadata: { reason, refundableAmountPaise },
                },
              ],
              { session },
            );
          }

          updatedBooking = booking;
        });

        return { booking: updatedBooking, refundableAmountPaise };
      } finally {
        await session.endSession();
      }
    },

    async ownerUpdateStatus({ bookingId, ownerUserId, status, reason = '' }, now = new Date()) {
      const session = await mongoose.startSession();
      try {
        let updatedBooking;
        await session.withTransaction(async () => {
          const booking = await Booking.findById(bookingId).session(session);
          if (!booking) throw ApiError.notFound('Booking not found', 'BOOKING_NOT_FOUND');
          if (!booking.ownerUserId.equals(ownerUserId)) {
            throw ApiError.forbidden('You do not own this booking turf', 'FORBIDDEN_OWNER');
          }
          if (!booking.canTransitionTo(status)) {
            throw ApiError.conflict(
              `Cannot transition booking from '${booking.status}' to '${status}'`,
              'INVALID_STATUS_TRANSITION',
            );
          }

          const checkInOpenAt = new Date(booking.startAt.getTime() - 30 * 60 * 1000);
          if (status === 'checked_in' && (now < checkInOpenAt || now > booking.endAt)) {
            throw ApiError.conflict(
              'Check-in is only allowed from 30 minutes before start time until end time',
              'CHECK_IN_WINDOW_INVALID',
            );
          }
          if (status === 'no_show' && now < booking.startAt) {
            throw ApiError.conflict(
              'Cannot mark no-show before the booking start time',
              'TOO_EARLY_FOR_NO_SHOW',
            );
          }
          if (status === 'completed') {
            const minCompleteAt = booking.status === 'checked_in' ? booking.startAt : booking.endAt;
            if (now < minCompleteAt) {
              throw ApiError.conflict(
                'Cannot mark booking as completed before its scheduled end time',
                'TOO_EARLY_TO_COMPLETE',
              );
            }
          }

          booking.applyStatusTransition(status, { by: ownerUserId, reason });
          await booking.save({ session });
          updatedBooking = booking;
        });

        return { booking: updatedBooking };
      } catch (err) {
        if (err?.code === 112) {
          throw ApiError.conflict(
            'Booking status changed concurrently. Please refresh and try again.',
            'INVALID_STATUS_TRANSITION',
          );
        }
        throw err;
      } finally {
        await session.endSession();
      }
    },
  };
}
