import os from 'node:os';
import { JobLock } from '../modules/admin/jobLock.model.js';

/**
 * Acquires a distributed MongoDB lease lock for a background job (P1-7).
 */
export async function withJobLock(name, leaseMs, fn, { lockedBy = `${os.hostname()}-${process.pid}` } = {}) {
  const now = new Date();
  const lockedUntil = new Date(now.getTime() + leaseMs);

  let acquired = false;
  try {
    const lock = await JobLock.findOneAndUpdate(
      {
        name,
        $or: [{ lockedUntil: { $lte: now } }, { lockedBy }],
      },
      { $set: { lockedBy, lockedUntil } },
      { upsert: true, new: true },
    );
    acquired = Boolean(lock && lock.lockedBy === lockedBy);
  } catch (err) {
    if (err?.code === 11000) return { ran: false, reason: 'locked_by_other' };
    throw err;
  }

  if (!acquired) return { ran: false, reason: 'locked_by_other' };

  try {
    const result = await fn();
    return { ran: true, result };
  } finally {
    await JobLock.updateOne({ name, lockedBy }, { $set: { lockedUntil: new Date(0) } });
  }
}
