'use strict';

// S1.2 Configure doctors' weekly schedules and time slots (+ public booking calendar)

const express = require('express');
const { transaction } = require('../db');
const { requireRole } = require('../auth');
const { badRequest, notFound } = require('../utils/errors');
const { isValidTime, isValidDate, toMinutes, todayLocal, assertNoErrors } = require('../utils/validate');
const { WEEKDAY_NAMES, SLOT_OPTIONS, buildCalendar, addDays } = require('../lib/slots');
const { bookedSlots } = require('../lib/appointments');
const { clock } = require('../utils/clock');

const SELECT_DOCTOR = `
  SELECT d.*, sp.name AS specialty_name
  FROM doctors d JOIN specialties sp ON sp.id = d.specialty_id`;

function getSchedule(db, doctorId) {
  return db
    .prepare('SELECT * FROM doctor_schedules WHERE doctor_id = ? ORDER BY ((weekday + 6) % 7)') // Monday first
    .all(doctorId);
}

function formatScheduleRow(r) {
  return {
    weekday: r.weekday,
    weekdayName: WEEKDAY_NAMES[r.weekday],
    start: r.start_time,
    end: r.end_time,
    breakStart: r.break_start,
    breakEnd: r.break_end,
  };
}

function formatDoctor(row, schedule) {
  const doctor = {
    id: row.id,
    fullName: row.full_name,
    title: row.title,
    specialtyId: row.specialty_id,
    specialtyName: row.specialty_name,
    bio: row.bio,
    yearsExperience: row.years_experience,
    consultationFee: row.consultation_fee,
    slotMinutes: row.slot_minutes,
    scheduleUpdatedAt: row.schedule_updated_at,
  };
  if (schedule) doctor.schedule = schedule.map(formatScheduleRow);
  return doctor;
}

/** Validates the PUT /schedule body. Returns rows ready to insert. */
function validateSchedule(body) {
  const errors = {};
  const slotMinutes = Number(body.slotMinutes);
  if (!SLOT_OPTIONS.includes(slotMinutes)) {
    errors.slotMinutes = `Slot interval must be one of: ${SLOT_OPTIONS.join(', ')} minutes.`;
  }
  if (!Array.isArray(body.days)) {
    errors.days = 'Working days are required.';
    assertNoErrors(errors);
  }

  const seen = new Set();
  const rows = [];
  for (const day of body.days) {
    const weekday = Number(day?.weekday);
    const key = `days.${weekday}`;
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      errors.days = 'Each working day must have a weekday from 0 (Sunday) to 6 (Saturday).';
      continue;
    }
    if (seen.has(weekday)) {
      errors[key] = `${WEEKDAY_NAMES[weekday]} is listed more than once.`;
      continue;
    }
    seen.add(weekday);

    const { start, end } = day;
    const breakStart = day.breakStart || null;
    const breakEnd = day.breakEnd || null;
    const name = WEEKDAY_NAMES[weekday];

    if (!isValidTime(start) || !isValidTime(end)) {
      errors[key] = `${name}: enter start and end times as HH:MM.`;
      continue;
    }
    if (toMinutes(start) >= toMinutes(end)) {
      errors[key] = `${name}: start time must be before end time.`;
      continue;
    }
    if (Boolean(breakStart) !== Boolean(breakEnd)) {
      errors[key] = `${name}: enter both break start and break end, or leave both empty.`;
      continue;
    }
    if (breakStart) {
      if (!isValidTime(breakStart) || !isValidTime(breakEnd)) {
        errors[key] = `${name}: enter break times as HH:MM.`;
        continue;
      }
      const [s, bs, be, e] = [start, breakStart, breakEnd, end].map(toMinutes);
      if (!(s < bs && bs < be && be < e)) {
        errors[key] = `${name}: the break must fall inside working hours.`;
        continue;
      }
    }
    if (SLOT_OPTIONS.includes(slotMinutes) && toMinutes(end) - toMinutes(start) < slotMinutes) {
      errors[key] = `${name}: working hours are shorter than one ${slotMinutes}-minute slot.`;
      continue;
    }
    rows.push({ weekday, start, end, breakStart, breakEnd });
  }
  assertNoErrors(errors);
  return { slotMinutes, rows };
}

module.exports = function doctorsRoutes(db) {
  const router = express.Router();

  const loadDoctor = (idParam) => {
    const id = Number(idParam);
    const row = Number.isInteger(id) && id > 0 ? db.prepare(`${SELECT_DOCTOR} WHERE d.id = ?`).get(id) : null;
    if (!row) throw notFound('Doctor not found.');
    return row;
  };

  // Public: list doctors (optionally by specialty).
  router.get('/', (req, res) => {
    const specialtyId = Number(req.query.specialtyId);
    const rows = Number.isInteger(specialtyId) && specialtyId > 0
      ? db.prepare(`${SELECT_DOCTOR} WHERE d.specialty_id = ? ORDER BY d.full_name`).all(specialtyId)
      : db.prepare(`${SELECT_DOCTOR} ORDER BY sp.name, d.full_name`).all();
    res.json({ doctors: rows.map((r) => formatDoctor(r, getSchedule(db, r.id))) });
  });

  // Public: one doctor's profile with weekly schedule.
  router.get('/:id', (req, res) => {
    const row = loadDoctor(req.params.id);
    res.json({ doctor: formatDoctor(row, getSchedule(db, row.id)) });
  });

  // Public: booking calendar (S4.3) — Available vs Booked slots for the next N days.
  router.get('/:id/slots', (req, res) => {
    const row = loadDoctor(req.params.id);
    const from = req.query.from ? String(req.query.from) : todayLocal();
    if (!isValidDate(from)) throw badRequest('`from` must be a date in YYYY-MM-DD format.');
    const days = req.query.days ? Number(req.query.days) : 7;
    if (!Number.isInteger(days) || days < 1 || days > 31) throw badRequest('`days` must be between 1 and 31.');
    const booked = bookedSlots(db, row.id, from, addDays(from, days));
    res.json({
      doctorId: row.id,
      slotMinutes: row.slot_minutes,
      calendar: buildCalendar(getSchedule(db, row.id), row.slot_minutes, from, days, clock.now(), booked),
    });
  });

  // Admin: set or update the weekly schedule and slot interval.
  router.put('/:id/schedule', requireRole('admin'), (req, res) => {
    const row = loadDoctor(req.params.id);
    const { slotMinutes, rows } = validateSchedule(req.body ?? {});

    transaction(db, () => {
      db.prepare('DELETE FROM doctor_schedules WHERE doctor_id = ?').run(row.id);
      const insert = db.prepare(
        `INSERT INTO doctor_schedules (doctor_id, weekday, start_time, end_time, break_start, break_end)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rows) insert.run(row.id, r.weekday, r.start, r.end, r.breakStart, r.breakEnd);
      db.prepare("UPDATE doctors SET slot_minutes = ?, schedule_updated_at = datetime('now') WHERE id = ?").run(
        slotMinutes,
        row.id,
      );
    });

    const updated = loadDoctor(row.id);
    const schedule = getSchedule(db, row.id);
    const today = todayLocal();
    res.json({
      doctor: formatDoctor(updated, schedule),
      calendar: buildCalendar(schedule, updated.slot_minutes, today, 7, clock.now(), bookedSlots(db, row.id, today, addDays(today, 7))),
    });
  });

  return router;
};
