import dayjs from 'dayjs';
import isSameOrBefore from 'dayjs/plugin/isSameOrBefore.js';
import isSameOrAfter from 'dayjs/plugin/isSameOrAfter.js';

dayjs.extend(isSameOrBefore);
dayjs.extend(isSameOrAfter);

// All scheduling works on calendar days at local midnight to avoid time-of-day drift.
export const startOfDay = (d) => dayjs(d).startOf('day');
export const todayStr = () => dayjs().format('YYYY-MM-DD');
export const fmt = (d) => (d ? dayjs(d).format('YYYY-MM-DD') : null);
export const fmtNice = (d) => (d ? dayjs(d).format('ddd D MMM') : 'Not set');

export const addDays = (d, n) => dayjs(d).startOf('day').add(n, 'day');
export const daysBetween = (a, b) =>
  dayjs(b).startOf('day').diff(dayjs(a).startOf('day'), 'day');

export const isWeekend = (d) => [0, 6].includes(dayjs(d).day());

// Returns the next allowed study date, skipping weekends if the user excludes them.
export function nextAllowedDay(date, includeWeekends) {
  let d = dayjs(date).startOf('day');
  if (includeWeekends) return d;
  while (isWeekend(d)) d = d.add(1, 'day');
  return d;
}

export const isPast = (dateStr) =>
  dateStr && dayjs(dateStr).startOf('day').isBefore(dayjs().startOf('day'));

export const isToday = (dateStr) =>
  dateStr && dayjs(dateStr).startOf('day').isSame(dayjs().startOf('day'));

export const isDueToday = (dateStr) =>
  dateStr && dayjs(dateStr).startOf('day').isSameOrBefore(dayjs().startOf('day'));
