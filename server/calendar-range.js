import { mondayOfThisWeekISO } from './tz.js';

const invalidRange = () => Object.assign(
  new Error('weekStart must be a real Monday in YYYY-MM-DD format (1900–2200).'),
  { status: 400 }
);

export function validCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function calendarWeekStart(value) {
  if (value === undefined) return mondayOfThisWeekISO();
  if (!validCalendarDate(value) || Number(value.slice(0, 4)) < 1900 ||
      Number(value.slice(0, 4)) > 2200 || new Date(value + 'T12:00:00Z').getUTCDay() !== 1) {
    throw invalidRange();
  }
  return value;
}

export function trimCalendarCache(cache) {
  const keys = [...cache.keys()].filter(key => key.startsWith('calendar:'));
  while (keys.length > 16) cache.delete(keys.shift());
}
