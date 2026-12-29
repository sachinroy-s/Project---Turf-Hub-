import { Booking } from '../modules/bookings/booking.model.js';
import { withJobLock } from './jobLock.js';

/**
 * Auto-completes past confirmed / checked_in bookings so customers can leave reviews (P1-1).
 */
export async function completePastBookingsOnce(now = new Date()) {
  const candidates = await Booking.find({
    status: { $in: ['confirmed', 'checked_in'] },
    endAt: { $lte: now },
  });

  let completedCount = 0;
  for (const booking of candidates) {
    if (!booking.canTransitionTo('completed')) continue;
    booking.applyStatusTransition('completed', { reason: 'Slot end time elapsed' });
    await booking.save();
    completedCount += 1;
  }

  return { completedCount };
}

export async function runCompletePastBookingsJob(now = new Date()) {
  return withJobLock('completePastBookings', 4 * 60_000, () => completePastBookingsOnce(now));
}
