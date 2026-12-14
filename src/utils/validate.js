'use strict';

const { badRequest } = require('./errors');
const { clock } = require('./clock');

/** Removes Vietnamese accents and normalises spacing/case, e.g. "Nguyễn Văn Đức" -> "nguyen van duc". */
function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Converts "+84 901-234-567" / "84901234567" / "0901.234.567" to "0901234567". Returns '' if empty. */
function normalizePhone(value) {
  let digits = String(value ?? '').replace(/[\s.\-()]/g, '');
  if (digits.startsWith('+84')) digits = '0' + digits.slice(3);
  else if (/^84\d{9}$/.test(digits)) digits = '0' + digits.slice(2);
  return digits;
}

const isValidPhone = (phone) => /^0[1-9]\d{8}$/.test(phone);
const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
const isValidTime = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** Today's date in the server's local time as 'YYYY-MM-DD'. */
function todayLocal(now = clock.now()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const toMinutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

const fromMinutes = (mins) =>
  `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

const trimOrNull = (v) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};

/** Throws a 400 error listing every invalid field, if any. */
function assertNoErrors(fields) {
  if (Object.keys(fields).length > 0) {
    throw badRequest('Please correct the highlighted fields.', fields);
  }
}

module.exports = {
  normalizeText,
  normalizePhone,
  isValidPhone,
  isValidEmail,
  isValidTime,
  isValidDate,
  todayLocal,
  toMinutes,
  fromMinutes,
  trimOrNull,
  assertNoErrors,
};
