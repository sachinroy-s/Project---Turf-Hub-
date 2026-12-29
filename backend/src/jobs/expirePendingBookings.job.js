import mongoose from 'mongoose';
import { Booking } from '../modules/bookings/booking.model.js';
import { SlotAllocation } from '../modules/bookings/slotAllocation.model.js';
import { withJobLock } from './jobLock.js';

/**
 * Expires stale pending_payment holds and releases their 30-min SlotAllocation ticks.
 */
export async function expirePendingBookingsOnce(now = new Date()) {
  const stale = await Booking.find({
    status: 'pending_payment',
    holdExpiresAt: { $lte: now },
  }).select('_id status');

  let expiredCount = 0;
  for (const item of stale) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const booking = await Booking.findOne({
          _id: item._id,
          status: 'pending_payment',
          holdExpiresAt: { $lte: now },
        }).session(session);
        if (!booking) return;

        booking.applyStatusTransition('expired', { reason: 'Payment hold expired' });
        await booking.save({ session });
        await SlotAllocation.deleteMany({ holderType: 'booking', holderId: booking._id }).session(
          session,
        );
        expiredCount += 1;
      });
    } finally {
      await session.endSession();
    }
  }

  return { expiredCount };
}

export async function runExpirePendingBookingsJob(now = new Date()) {
  return withJobLock('expirePendingBookings', 55_000, () => expirePendingBookingsOnce(now));
}
