'use strict';

// S3.1 Book · S3.2 Check in / complete · S3.3 Reschedule / cancel
// S3.4 Doctor's daily list · S5.2 Patient's upcoming and past appointments
// S6.3 Export the day's appointments to CSV

const express = require('express');
const { requireRole } = require('../auth');
const { badRequest, notFound } = require('../utils/errors');
const { isValidDate, todayLocal, normalizeText } = require('../utils/validate');
const { clock } = require('../utils/clock');
const A = require('../lib/appointments');

const STAFF = ['admin', 'receptionist'];

/** One CSV cell: quoted when needed, and never read as a formula by Excel. */
function csvCell(value) {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 0912345678 -> "0912 345 678" (spreadsheets keep the leading zero of text with spaces). */
function formatPhone(phone) {
  const d = String(phone ?? '');
  return /^\d{10}$/.test(d) ? `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}` : d;
}

module.exports = function appointmentsRoutes(db, notifier) {
  const router = express.Router();

  const load = (req) => {
    const id = Number(req.params.id);
    const row = Number.isInteger(id) && id > 0 ? A.getRow(db, id) : null;
    if (!row) throw notFound('Appointment not found.');
    A.assertCanView(db, req.user, row);
    return row;
  };
  const dateParam = (value) => {
    const date = value ? String(value) : todayLocal();
    if (!isValidDate(date)) throw badRequest('`date` must be YYYY-MM-DD.');
    return date;
  };

  // S3.1 Book. Patients always book for themselves; staff book for a chosen patient.
  router.post('/', requireRole('patient', ...STAFF), (req, res) => {
    const body = req.body ?? {};
    const isPatient = req.user.role === 'patient';
    if (isPatient && !req.user.patientId) throw badRequest('Your account has no patient profile. Please contact reception.');
    const row = A.book(db, {
      patientId: isPatient ? req.user.patientId : body.patientId,
      doctorId: body.doctorId,
      serviceId: body.serviceId,
      date: body.date,
      start: body.start,
      symptoms: body.symptoms,
      bookedVia: isPatient ? 'online' : 'reception',
      userId: req.user.id,
    });
    const emailId = notifier.enqueue(row.id, 'confirmation');
    res.status(201).json({ appointment: A.format(row), emailQueued: Boolean(emailId) });
  });

  // S5.2 The logged-in patient's appointments, split into upcoming and history.
  router.get('/mine', requireRole('patient'), (req, res) => {
    const rows = db.prepare(`${A.SELECT} WHERE a.patient_id = ? ORDER BY a.appt_date, a.start_time`).all(req.user.patientId ?? 0);
    const now = clock.now();
    const today = todayLocal(now);
    const upcoming = [];
    const past = [];
    for (const r of rows) {
      // Upcoming: still active and today or later. Everything else is visit history.
      const isUpcoming = ['confirmed', 'checked_in'].includes(r.status) && r.appt_date >= today;
      (isUpcoming ? upcoming : past).push(A.format(r, { now }));
    }
    past.reverse(); // most recent first
    res.json({ upcoming, past });
  });

  // S3.4 A doctor's own appointments for one day, in time order.
  router.get('/doctor', requireRole('doctor'), (req, res) => {
    const date = dateParam(req.query.date);
    const rows = db
      .prepare(`${A.SELECT} WHERE a.doctor_id = ? AND a.appt_date = ? ORDER BY a.start_time`)
      .all(req.user.doctorId ?? 0, date);
    const active = rows.filter((r) => r.status !== 'cancelled');
    res.json({
      date,
      appointments: active.map((r) => A.format(r)),
      cancelledCount: rows.length - active.length,
    });
  });

  // S3.2 Front-desk daily list: all doctors, optional doctor/status filter and search.
  router.get('/', requireRole(...STAFF), (req, res) => {
    const date = dateParam(req.query.date);
    const where = ['a.appt_date = ?'];
    const params = [date];
    const doctorId = Number(req.query.doctorId);
    if (Number.isInteger(doctorId) && doctorId > 0) {
      where.push('a.doctor_id = ?');
      params.push(doctorId);
    }
    if (req.query.status && A.STATUS_LABEL[req.query.status]) {
      where.push('a.status = ?');
      params.push(req.query.status);
    }
    const q = String(req.query.q ?? '').trim();
    if (q) {
      const or = ["p.name_search LIKE ?", 'p.patient_code = ?', 'a.code = ?'];
      params.push(`%${normalizeText(q).replace(/[\\%_]/g, '')}%`, q.toUpperCase(), q.toUpperCase());
      const digits = q.replace(/\D/g, '');
      if (digits.length >= 3) {
        or.push('p.phone LIKE ?');
        params.push(`%${digits}%`);
      }
      where.push(`(${or.join(' OR ')})`);
    }
    const rows = db.prepare(`${A.SELECT} WHERE ${where.join(' AND ')} ORDER BY a.start_time, d.full_name`).all(...params);
    const counts = db
      .prepare('SELECT status, COUNT(*) AS n FROM appointments WHERE appt_date = ? GROUP BY status')
      .all(date)
      .reduce((acc, r) => ({ ...acc, [r.status]: r.n }), { confirmed: 0, checked_in: 0, completed: 0, cancelled: 0 });
    res.json({ date, appointments: rows.map((r) => A.format(r)), counts });
  });

  // S6.3 Export the daily list to a CSV file for the front desk (opens in Excel with Vietnamese accents intact).
  //   AC: ... a downloadable CSV file is generated containing Patient Name, Phone, Doctor Name, Time Slot, Status.
  router.get('/export.csv', requireRole(...STAFF), (req, res) => {
    const date = dateParam(req.query.date);
    const where = ['a.appt_date = ?'];
    const params = [date];
    const doctorId = Number(req.query.doctorId);
    if (Number.isInteger(doctorId) && doctorId > 0) {
      where.push('a.doctor_id = ?');
      params.push(doctorId);
    }
    if (req.query.status && A.STATUS_LABEL[req.query.status]) {
      where.push('a.status = ?');
      params.push(req.query.status);
    } else {
      where.push("a.status <> 'cancelled'"); // the day's working list: cancelled visits are left out
    }
    const rows = db.prepare(`${A.SELECT} WHERE ${where.join(' AND ')} ORDER BY a.start_time, d.full_name`).all(...params);
    const lines = [
      ['Patient Name', 'Phone', 'Doctor Name', 'Time Slot', 'Status'],
      ...rows.map((r) => [
        r.patient_name,
        formatPhone(r.patient_phone),
        r.doctor_name,
        `${r.start_time}-${r.end_time}`,
        A.STATUS_LABEL[r.status],
      ]),
    ];
    const csv = '\uFEFF' + lines.map((cols) => cols.map(csvCell).join(',')).join('\r\n') + '\r\n';
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="appointments-${date}.csv"`);
    res.send(csv);
  });

  router.get('/:id', requireRole(), (req, res) => {
    const row = load(req);
    const events = db
      .prepare(
        `SELECT e.event, e.detail, e.created_at, u.full_name AS by_name FROM appointment_events e
         LEFT JOIN users u ON u.id = e.user_id WHERE e.appointment_id = ? ORDER BY e.id`,
      )
      .all(row.id);
    res.json({ appointment: A.format(row), events });
  });

  // S3.3 Cancel — patients must do it at least 4 hours ahead; staff can cancel any time before the visit.
  router.post('/:id/cancel', requireRole('patient', ...STAFF), (req, res) => {
    const row = load(req);
    const updated = A.cancel(db, row, {
      reason: req.body?.reason,
      userId: req.user.id,
      enforceCutoff: req.user.role === 'patient',
    });
    notifier.enqueue(updated.id, 'cancelled');
    res.json({ appointment: A.format(updated) });
  });

  // S3.3 Reschedule to another free slot of the same doctor.
  router.post('/:id/reschedule', requireRole('patient', ...STAFF), (req, res) => {
    const row = load(req);
    const updated = A.reschedule(db, row, {
      date: req.body?.date,
      start: req.body?.start,
      userId: req.user.id,
      enforceCutoff: req.user.role === 'patient',
    });
    notifier.enqueue(updated.id, 'rescheduled');
    res.json({ appointment: A.format(updated) });
  });

  // S3.2 Check in (front desk).
  router.post('/:id/check-in', requireRole(...STAFF), (req, res) => {
    const updated = A.checkIn(db, load(req), { userId: req.user.id });
    res.json({ appointment: A.format(updated) });
  });

  // S3.2 Complete (front desk or the treating doctor), with consultation notes.
  router.post('/:id/complete', requireRole('doctor', ...STAFF), (req, res) => {
    const updated = A.complete(db, load(req), { userId: req.user.id, notes: req.body?.notes });
    res.json({ appointment: A.format(updated) });
  });

  return router;
};
