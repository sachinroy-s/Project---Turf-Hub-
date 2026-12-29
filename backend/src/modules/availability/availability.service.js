import mongoose from 'mongoose';
import { Turf } from '../turfs/turf.model.js';
import { TurfDayLock } from './turfDayLock.model.js';
import { Availability } from './availability.model.js';
import { Booking } from '../bookings/booking.model.js';
import { SlotAllocation } from '../bookings/slotAllocation.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { timeToMinutes } from '../../utils/timeValidators.js';
import {
  generateAllocationTicks,
  getDayOfWeek,
  localDateTimeToUtc,
  minutesToTime,
} from '../../utils/timezone.js';

/**
 * Computes unit slot price in integer paise using turf base/weekend/peak rules.
 */
export function resolveSlotPricePaise(turf, dateStr, startTime) {
  const dow = getDayOfWeek(dateStr);
  const isWeekend = dow === 0 || dow === 6;

  let price = turf.pricing.basePricePerSlotPaise;
  if (isWeekend && turf.pricing.weekendPricePerSlotPaise != null) {
    price = turf.pricing.weekendPricePerSlotPaise;
  }

  const startMins = timeToMinutes(startTime);
  const peakHours = turf.pricing.peakHours || [];
  const inPeak = peakHours.some(
    (w) => startMins >= timeToMinutes(w.startTime) && startMins < timeToMinutes(w.endTime),
  );
  if (inPeak && turf.pricing.peakHourPricePerSlotPaise != null) {
    price = turf.pricing.peakHourPricePerSlotPaise;
  }

  return price;
}

/**
 * Atomically acquires and increments the per-(turfId, date) lock document (P0-1).
 * Must be called inside an active MongoDB transaction session.
 */
export async function acquireTurfDayLock(turfId, date, session) {
  return TurfDayLock.findOneAndUpdate(
    { turfId, date },
    { $inc: { version: 1 } },
    { upsert: true, new: true, session },
  );
}

export function createAvailabilityService() {
  return {
    acquireTurfDayLock,

    async getSlotsForDate(turfId, date, now = new Date()) {
      const turf = await Turf.findOne({ _id: turfId, approvalStatus: 'approved', isActive: true });
      if (!turf) {
        throw ApiError.notFound('Turf not found', 'TURF_NOT_FOUND');
      }

      const tz = turf.location.timezone || 'Asia/Kolkata';
      const dow = getDayOfWeek(date);
      const daySchedule = turf.operatingHours.schedule.find((d) => d.dayOfWeek === dow);

      if (!daySchedule || !daySchedule.isOpen) {
        return { date, timezone: tz, slotDurationMinutes: turf.operatingHours.slotDurationMinutes, slots: [] };
      }

      const dayStartUtc = localDateTimeToUtc(date, daySchedule.openTime, tz);
      const dayEndUtc = localDateTimeToUtc(date, daySchedule.closeTime, tz);

      // Load active allocations overlapping this day
      const allocations = await SlotAllocation.find({
        turfId: turf._id,
        tickStartAt: { $gte: dayStartUtc, $lt: dayEndUtc },
      }).lean();

      const bookingIds = allocations
        .filter((a) => a.holderType === 'booking')
        .map((a) => a.holderId);
      const bookings =
        bookingIds.length > 0
          ? await Booking.find({ _id: { $in: bookingIds } })
              .select('_id status holdExpiresAt')
              .lean()
          : [];
      const bookingMap = new Map(bookings.map((b) => [b._id.toString(), b]));

      const tickStatusMap = new Map();
      for (const alloc of allocations) {
        const key = alloc.tickStartAt.getTime();
        if (alloc.holderType === 'availability') {
          tickStatusMap.set(key, 'blocked');
        } else {
          const booking = bookingMap.get(alloc.holderId.toString());
          if (!booking) continue;
          if (booking.status === 'pending_payment') {
            // Lazily ignore expired holds
            if (booking.holdExpiresAt && booking.holdExpiresAt > now) {
              tickStatusMap.set(key, 'held');
            }
          } else if (['confirmed', 'checked_in', 'completed'].includes(booking.status)) {
            tickStatusMap.set(key, 'booked');
          }
        }
      }

      const duration = turf.operatingHours.slotDurationMinutes;
      const openMins = timeToMinutes(daySchedule.openTime);
      const closeMins = timeToMinutes(daySchedule.closeTime);
      const slots = [];

      for (let m = openMins; m + duration <= closeMins; m += duration) {
        const startTime = minutesToTime(m);
        const endTime = minutesToTime(m + duration);
        const startAt = localDateTimeToUtc(date, startTime, tz);
        const endAt = localDateTimeToUtc(date, endTime, tz);
        const ticks = generateAllocationTicks(startAt, endAt);

        let status = 'available';
        if (startAt <= now) {
          status = 'past';
        } else {
          for (const t of ticks) {
            const tickState = tickStatusMap.get(t.getTime());
            if (tickState === 'booked') {
              status = 'booked';
              break;
            }
            if (tickState === 'blocked') {
              status = 'blocked';
            } else if (tickState === 'held' && status === 'available') {
              status = 'held';
            }
          }
        }

        slots.push({
          startTime,
          endTime,
          startAt: startAt.toISOString(),
          endAt: endAt.toISOString(),
          pricePaise: resolveSlotPricePaise(turf, date, startTime),
          currency: turf.pricing.currency || 'INR',
          status,
        });
      }

      return {
        date,
        timezone: tz,
        slotDurationMinutes: duration,
        slots,
      };
    },

    async listBlocks(turfId, ownerUserId, query = {}) {
      const turf = await Turf.findById(turfId).select('_id ownerUserId');
      if (!turf) throw ApiError.notFound('Turf not found', 'TURF_NOT_FOUND');
      if (!turf.ownerUserId.equals(ownerUserId)) {
        throw ApiError.forbidden('You do not own this turf', 'FORBIDDEN_OWNER');
      }

      const filter = { turfId };
      if (query.date) filter.date = query.date;

      const blocks = await Availability.find(filter).sort({ startAt: 1 });
      return { blocks };
    },

    async createBlock(turfId, ownerUserId, payload) {
      const turf = await Turf.findById(turfId);
      if (!turf) throw ApiError.notFound('Turf not found', 'TURF_NOT_FOUND');
      if (!turf.ownerUserId.equals(ownerUserId)) {
        throw ApiError.forbidden('You do not own this turf', 'FORBIDDEN_OWNER');
      }

      const tz = turf.location.timezone || 'Asia/Kolkata';
      const startAt = localDateTimeToUtc(payload.date, payload.startTime, tz);
      const endAt = localDateTimeToUtc(payload.date, payload.endTime, tz);
      const ticks = generateAllocationTicks(startAt, endAt);

      const session = await mongoose.startSession();
      try {
        let createdBlock;
        await session.withTransaction(async () => {
          await acquireTurfDayLock(turf._id, payload.date, session);

          // Lazily clear any expired pending holds on these ticks before blocking
          const existingAllocs = await SlotAllocation.find({
            turfId: turf._id,
            tickStartAt: { $in: ticks },
          }).session(session);

          const bookingIds = existingAllocs
            .filter((a) => a.holderType === 'booking')
            .map((a) => a.holderId);
          if (bookingIds.length > 0) {
            const expiredBookings = await Booking.find({
              _id: { $in: bookingIds },
              status: 'pending_payment',
              holdExpiresAt: { $lte: new Date() },
            }).session(session);
            for (const eb of expiredBookings) {
              eb.applyStatusTransition('expired', { reason: 'Hold expired lazily before block' });
              await eb.save({ session });
              await SlotAllocation.deleteMany({ holderType: 'booking', holderId: eb._id }).session(
                session,
              );
            }
          }

          const [block] = await Availability.create(
            [
              {
                turfId: turf._id,
                ownerUserId,
                date: payload.date,
                startTime: payload.startTime,
                endTime: payload.endTime,
                startAt,
                endAt,
                type: payload.type || 'blocked',
                reason: payload.reason || '',
                createdBy: ownerUserId,
              },
            ],
            { session },
          );

          await SlotAllocation.insertMany(
            ticks.map((tickStartAt) => ({
              turfId: turf._id,
              tickStartAt,
              holderType: 'availability',
              holderId: block._id,
            })),
            { session, ordered: true },
          );

          createdBlock = block;
        });

        return { block: createdBlock };
      } catch (err) {
        if (err?.code === 11000) {
          throw ApiError.conflict(
            'Cannot block slot: overlaps an existing booking or blocked window',
            'SLOT_CONFLICT',
          );
        }
        throw err;
      } finally {
        await session.endSession();
      }
    },

    async removeBlock(blockId, ownerUserId) {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          const block = await Availability.findById(blockId).session(session);
          if (!block) throw ApiError.notFound('Blocked slot not found', 'BLOCK_NOT_FOUND');
          if (!block.ownerUserId.equals(ownerUserId)) {
            throw ApiError.forbidden('You do not own this blocked slot', 'FORBIDDEN_OWNER');
          }

          await SlotAllocation.deleteMany({
            holderType: 'availability',
            holderId: block._id,
          }).session(session);
          await Availability.deleteOne({ _id: block._id }).session(session);
        });
        return { removed: true };
      } finally {
        await session.endSession();
      }
    },
  };
}
