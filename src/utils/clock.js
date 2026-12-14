'use strict';

// One place to read the current time, so tests can move the clock
// (e.g. to check the 4-hour cancel rule or the 24-hour reminder).

const clock = {
  now: () => new Date(),
};

/** 'YYYY-MM-DD' and 'HH:MM' of a Date in clinic local time. */
function parts(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

/** Local Date for an appointment date + 'HH:MM'. */
const localDateTime = (dateStr, hhmm) => new Date(`${dateStr}T${hhmm}:00`);

/** SQLite datetime('now') strings are UTC: '2026-12-05 03:12:00'. */
const fromSqlUtc = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z') : null);
const toSqlUtc = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

module.exports = { clock, parts, localDateTime, fromSqlUtc, toSqlUtc };
