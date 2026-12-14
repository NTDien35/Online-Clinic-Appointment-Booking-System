'use strict';

const { toMinutes, fromMinutes, todayLocal } = require('../utils/validate');
const { clock } = require('../utils/clock');

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SLOT_OPTIONS = [10, 15, 20, 30, 45, 60];

/** Adds `days` to a 'YYYY-MM-DD' date string. */
function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

function weekdayOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Slots inside one working window [startMin, endMin). */
function windowSlots(startMin, endMin, slotMinutes) {
  const slots = [];
  for (let t = startMin; t + slotMinutes <= endMin; t += slotMinutes) {
    slots.push({ start: fromMinutes(t), end: fromMinutes(t + slotMinutes) });
  }
  return slots;
}

/** All slots for one weekday's schedule row, skipping the break. */
function slotsForRow(row, slotMinutes) {
  const start = toMinutes(row.start_time);
  const end = toMinutes(row.end_time);
  if (row.break_start && row.break_end) {
    return [
      ...windowSlots(start, toMinutes(row.break_start), slotMinutes),
      ...windowSlots(toMinutes(row.break_end), end, slotMinutes),
    ];
  }
  return windowSlots(start, end, slotMinutes);
}

/**
 * S1.2 / S4.3 Builds the booking calendar for `days` days starting at `fromDate`.
 * Slots that already started today are left out. `booked` is a Set of "YYYY-MM-DD HH:MM"
 * keys for slots that already have an active appointment (S3.1); those are marked "booked".
 */
function buildCalendar(scheduleRows, slotMinutes, fromDate, days = 7, now = clock.now(), booked = new Set()) {
  const byWeekday = new Map(scheduleRows.map((r) => [r.weekday, r]));
  const today = todayLocal(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const calendar = [];

  for (let i = 0; i < days; i++) {
    const date = addDays(fromDate, i);
    if (date < today) continue;
    const weekday = weekdayOf(date);
    const row = byWeekday.get(weekday);
    let slots = row ? slotsForRow(row, slotMinutes) : [];
    if (date === today) slots = slots.filter((s) => toMinutes(s.start) > nowMinutes);
    calendar.push({
      date,
      weekday,
      weekdayName: WEEKDAY_NAMES[weekday],
      working: Boolean(row),
      slots: slots.map((s) => ({ ...s, status: booked.has(`${date} ${s.start}`) ? 'booked' : 'available' })),
    });
  }
  return calendar;
}

module.exports = { WEEKDAY_NAMES, SLOT_OPTIONS, addDays, weekdayOf, slotsForRow, buildCalendar };
