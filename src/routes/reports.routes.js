'use strict';

// S6.1 Appointments by specialty (date range) · S6.2 Clinic performance (top doctors, peak hours)

const express = require('express');
const { requireRole } = require('../auth');
const { badRequest } = require('../utils/errors');
const { isValidDate, todayLocal } = require('../utils/validate');

const utc = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 86_400_000);

module.exports = function reportsRoutes(db) {
  const router = express.Router();
  router.use(requireRole('admin'));

  // S6.1 Totals per specialty: all bookings, completed, cancelled, still open.
  router.get('/specialty', (req, res) => {
    const from = String(req.query.from ?? '');
    const to = String(req.query.to ?? '');
    const fields = {};
    if (!isValidDate(from)) fields.from = 'Choose a start date.';
    if (!isValidDate(to)) fields.to = 'Choose an end date.';
    if (!Object.keys(fields).length && from > to) fields.to = 'End date must be on or after the start date.';
    if (!Object.keys(fields).length && daysBetween(from, to) > 366) fields.to = 'Choose a range of one year or less.';
    if (Object.keys(fields).length) throw badRequest('Please choose a valid date range.', fields);

    const rows = db
      .prepare(
        `SELECT sp.id, sp.name,
           COUNT(a.id) AS total,
           SUM(CASE WHEN a.status = 'completed' THEN 1 ELSE 0 END) AS completed,
           SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
           SUM(CASE WHEN a.status IN ('confirmed', 'checked_in') THEN 1 ELSE 0 END) AS open
         FROM specialties sp
         LEFT JOIN doctors d ON d.specialty_id = sp.id
         LEFT JOIN appointments a ON a.doctor_id = d.id AND a.appt_date BETWEEN ? AND ?
         GROUP BY sp.id ORDER BY total DESC, sp.name`,
      )
      .all(from, to)
      .map((r) => ({
        specialtyId: r.id,
        specialtyName: r.name,
        total: r.total,
        completed: r.completed ?? 0,
        cancelled: r.cancelled ?? 0,
        open: r.open ?? 0,
        cancellationRate: r.total ? Math.round(((r.cancelled ?? 0) / r.total) * 1000) / 10 : 0,
      }));
    const totals = rows.reduce(
      (t, r) => ({ total: t.total + r.total, completed: t.completed + r.completed, cancelled: t.cancelled + r.cancelled, open: t.open + r.open }),
      { total: 0, completed: 0, cancelled: 0, open: 0 },
    );
    res.json({ from, to, rows, totals });
  });

  // S6.2 Monthly performance: ranked doctors by consultations and bookings by hour.
  router.get('/performance', (req, res) => {
    const month = String(req.query.month ?? todayLocal().slice(0, 7));
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw badRequest('Month must be YYYY-MM.', { month: 'Choose a month.' });
    const [y, m] = month.split('-').map(Number);
    const from = `${month}-01`;
    const end = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;

    const summary = db
      .prepare(
        `SELECT COUNT(*) AS bookings,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
           SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
           COUNT(DISTINCT CASE WHEN status <> 'cancelled' THEN patient_id END) AS patients
         FROM appointments WHERE appt_date BETWEEN ? AND ?`,
      )
      .get(from, end);

    const topDoctors = db
      .prepare(
        `SELECT d.id, d.full_name, sp.name AS specialty_name,
           SUM(CASE WHEN a.status = 'completed' THEN 1 ELSE 0 END) AS consultations,
           SUM(CASE WHEN a.status <> 'cancelled' THEN 1 ELSE 0 END) AS bookings,
           SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled
         FROM doctors d JOIN specialties sp ON sp.id = d.specialty_id
         LEFT JOIN appointments a ON a.doctor_id = d.id AND a.appt_date BETWEEN ? AND ?
         GROUP BY d.id ORDER BY consultations DESC, bookings DESC, d.full_name`,
      )
      .all(from, end)
      .map((r, i) => ({
        rank: i + 1,
        doctorId: r.id,
        fullName: r.full_name,
        specialtyName: r.specialty_name,
        consultations: r.consultations ?? 0,
        bookings: r.bookings ?? 0,
        cancelled: r.cancelled ?? 0,
      }));

    // Bookings per starting hour (cancelled bookings excluded — they did not take up the slot).
    const byHour = db
      .prepare(
        `SELECT CAST(substr(start_time, 1, 2) AS INTEGER) AS hour, COUNT(*) AS n FROM appointments
         WHERE appt_date BETWEEN ? AND ? AND status <> 'cancelled' GROUP BY hour ORDER BY hour`,
      )
      .all(from, end);
    const hours = [];
    const minHour = Math.min(7, ...byHour.map((h) => h.hour));
    const maxHour = Math.max(17, ...byHour.map((h) => h.hour));
    for (let h = minHour; h <= maxHour; h++) {
      hours.push({ hour: h, label: `${String(h).padStart(2, '0')}:00`, bookings: byHour.find((x) => x.hour === h)?.n ?? 0 });
    }
    const peakHours = [...hours]
      .filter((h) => h.bookings > 0)
      .sort((a, b) => b.bookings - a.bookings || a.hour - b.hour)
      .slice(0, 3);

    const byWeekday = db
      .prepare(
        `SELECT CAST(strftime('%w', appt_date) AS INTEGER) AS weekday, COUNT(*) AS n FROM appointments
         WHERE appt_date BETWEEN ? AND ? AND status <> 'cancelled' GROUP BY weekday`,
      )
      .all(from, end);

    res.json({
      month,
      from,
      to: end,
      summary: {
        bookings: summary.bookings ?? 0,
        completed: summary.completed ?? 0,
        cancelled: summary.cancelled ?? 0,
        patients: summary.patients ?? 0,
        cancellationRate: summary.bookings ? Math.round(((summary.cancelled ?? 0) / summary.bookings) * 1000) / 10 : 0,
      },
      topDoctors,
      hours,
      peakHours,
      byWeekday: [1, 2, 3, 4, 5, 6, 0].map((w) => ({ weekday: w, bookings: byWeekday.find((x) => x.weekday === w)?.n ?? 0 })),
    });
  });

  return router;
};
