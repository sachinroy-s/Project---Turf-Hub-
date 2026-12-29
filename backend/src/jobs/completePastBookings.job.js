import mongoose from 'mongoose';
import { Booking } from '../modules/bookings/booking.model.js';
import { withJobLock } from './jobLock.js';

/**
 * Auto-completes past confirmed / checked_in bookings inside transactions
 * so concurrent cancels/updates cannot be overwritten (P1-1).
 */
export async function completePastBookingsOnce(now = new Date()) {
  const candidates = await Booking.find({
    status: { $in: ['confirmed', 'checked_in'] },
    endAt: { $lte: now },
  }).select('_id');

  let completedCount = 0;
  for (const item of candidates) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const booking = await Booking.findOne({
          _id: item._id,
          status: { $in: ['confirmed', 'checked_in'] },
          endAt: { $lte: now },
        }).session(session);
        if (!booking || !booking.canTransitionTo('completed')) return;

        booking.applyStatusTransition('completed', { reason: 'Slot end time elapsed' });
        await booking.save({ session });
        completedCount += 1;
      });
    } finally {
      await session.endSession();
    }
  }

  return { completedCount };
}

export async function runCompletePastBookingsJob(now = new Date()) {
  return withJobLock('completePastBookings', 4 * 60_000, () => completePastBookingsOnce(now));
}
