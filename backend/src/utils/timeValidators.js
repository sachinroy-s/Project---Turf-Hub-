/**
 * Shared date/time alignment validators enforcing Architecture v2.1:
 * - H-1: Same-day local operating windows (openTime < closeTime).
 * - H-2: Strict 30-minute boundary alignment (:00 or :30; 24:00 allowed as closing end-of-day).
 */

export const DATE_STRING_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const ALIGNED_START_TIME_REGEX = /^([01]\d|2[0-3]):(00|30)$/;
export const ALIGNED_END_TIME_REGEX = /^(([01]\d|2[0-3]):(00|30)|24:00)$/;
export const HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidDateString(value) {
  if (typeof value !== 'string' || !DATE_STRING_REGEX.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function isAlignedStartTime(value) {
  return typeof value === 'string' && ALIGNED_START_TIME_REGEX.test(value);
}

export function isAlignedEndTime(value) {
  return typeof value === 'string' && ALIGNED_END_TIME_REGEX.test(value);
}

export function timeToMinutes(value) {
  if (value === '24:00') return 24 * 60;
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
}

export function isSameDayWindowValid(openTime, closeTime) {
  if (!isAlignedStartTime(openTime) || !isAlignedEndTime(closeTime)) return false;
  return timeToMinutes(openTime) < timeToMinutes(closeTime);
}

export function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz.trim()) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}
