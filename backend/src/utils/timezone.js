import { ALLOCATION_TICK_MINUTES } from '../constants/enums.js';
import { timeToMinutes } from './timeValidators.js';

const TICK_MS = ALLOCATION_TICK_MINUTES * 60 * 1000;

/**
 * Computes timezone offset in minutes (UTC -> local) for a given UTC Date instant.
 * Pure Node Intl API — zero external timezone library dependency.
 */
function getOffsetMinutes(utcDate, timeZone = 'Asia/Kolkata') {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = Object.fromEntries(
    formatter
      .formatToParts(utcDate)
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, p.value]),
  );

  const hour = parts.hour === '24' ? 0 : Number(parts.hour);
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    hour,
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - utcDate.getTime()) / 60000);
}

/**
 * Converts a local (YYYY-MM-DD, HH:mm | 24:00) pair in `timeZone` to an exact UTC Date.
 */
export function localDateTimeToUtc(dateStr, timeStr, timeZone = 'Asia/Kolkata') {
  const [year, month, day] = dateStr.split('-').map(Number);
  const mins = timeToMinutes(timeStr);
  const approxUtc = new Date(Date.UTC(year, month - 1, day, 0, mins, 0, 0));
  const offset1 = getOffsetMinutes(approxUtc, timeZone);
  const adjusted = new Date(approxUtc.getTime() - offset1 * 60000);
  const offset2 = getOffsetMinutes(adjusted, timeZone);
  return new Date(approxUtc.getTime() - offset2 * 60000);
}

/**
 * Returns local dayOfWeek (0 = Sunday .. 6 = Saturday) for YYYY-MM-DD.
 */
export function getDayOfWeek(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/**
 * Returns current local YYYY-MM-DD string in `timeZone`.
 */
export function getLocalTodayString(timeZone = 'Asia/Kolkata', now = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now);
}

export function diffDaysBetweenDateStrings(fromDateStr, toDateStr) {
  const [fy, fm, fd] = fromDateStr.split('-').map(Number);
  const [ty, tm, td] = toDateStr.split('-').map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / (24 * 60 * 60 * 1000));
}

export function minutesToTime(totalMinutes) {
  if (totalMinutes === 24 * 60) return '24:00';
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Generates exact 30-minute UTC tick Date instants covering [startAt, endAt).
 */
export function generateAllocationTicks(startAt, endAt) {
  const ticks = [];
  for (let ms = startAt.getTime(); ms < endAt.getTime(); ms += TICK_MS) {
    ticks.push(new Date(ms));
  }
  return ticks;
}
