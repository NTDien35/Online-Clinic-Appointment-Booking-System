'use strict';

// S1.4 Filter service and doctor schedule records by specialty or status, with the total count.

const express = require('express');
const { requireRole } = require('../auth');
const { badRequest } = require('../utils/errors');
const { WEEKDAY_NAMES } = require('../lib/slots');

const SERVICE_STATUSES = ['active', 'archived'];
const DOCTOR_STATUSES = ['active', 'inactive']; // active = has working hours

function parseFilters(query, statuses) {
  const specialtyId = query.specialtyId ? Number(query.specialtyId) : null;
  if (specialtyId !== null && !(Number.isInteger(specialtyId) && specialtyId > 0)) throw badRequest('Invalid specialty filter.');
  const status = query.status ? String(query.status).toLowerCase() : null;
  if (status !== null && !statuses.includes(status)) throw badRequest(`Status must be one of: ${statuses.join(', ')}.`);
  return { specialtyId, status };
}

module.exports = function adminRoutes(db) {
  const router = express.Router();
  router.use(requireRole('admin'));

  router.get('/services', (req, res) => {
    const { specialtyId, status } = parseFilters(req.query, SERVICE_STATUSES);
    const where = [];
    const params = [];
    if (specialtyId) {
      where.push('s.specialty_id = ?');
      params.push(specialtyId);
    }
    if (status) {
      where.push('s.status = ?');
      params.push(status);
    }
    const rows = db
      .prepare(
        `SELECT s.*, sp.name AS specialty_name,
           (SELECT COUNT(*) FROM appointments a WHERE a.service_id = s.id) AS booking_count
         FROM services s JOIN specialties sp ON sp.id = s.specialty_id
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY sp.name, s.name`,
      )
      .all(...params);
    res.json({
      total: rows.length,
      services: rows.map((s) => ({
        id: s.id,
        name: s.name,
        specialtyId: s.specialty_id,
        specialtyName: s.specialty_name,
        durationMinutes: s.duration_minutes,
        fee: s.fee,
        status: s.status,
        archivedAt: s.archived_at,
        bookingCount: s.booking_count,
      })),
    });
  });

  router.get('/doctor-schedules', (req, res) => {
    const { specialtyId, status } = parseFilters(req.query, DOCTOR_STATUSES);
    const where = [];
    const params = [];
    if (specialtyId) {
      where.push('d.specialty_id = ?');
      params.push(specialtyId);
    }
    const hasSchedule = 'EXISTS (SELECT 1 FROM doctor_schedules x WHERE x.doctor_id = d.id)';
    if (status === 'active') where.push(hasSchedule);
    if (status === 'inactive') where.push(`NOT ${hasSchedule}`);
    const rows = db
      .prepare(
        `SELECT d.*, sp.name AS specialty_name FROM doctors d JOIN specialties sp ON sp.id = d.specialty_id
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY sp.name, d.full_name`,
      )
      .all(...params);
    const scheduleStmt = db.prepare(
      'SELECT * FROM doctor_schedules WHERE doctor_id = ? ORDER BY ((weekday + 6) % 7)',
    );
    res.json({
      total: rows.length,
      doctors: rows.map((d) => {
        const days = scheduleStmt.all(d.id);
        return {
          id: d.id,
          fullName: d.full_name,
          specialtyId: d.specialty_id,
          specialtyName: d.specialty_name,
          slotMinutes: d.slot_minutes,
          status: days.length ? 'active' : 'inactive',
          workingDays: days.map((x) => ({
            weekdayName: WEEKDAY_NAMES[x.weekday],
            start: x.start_time,
            end: x.end_time,
            breakStart: x.break_start,
            breakEnd: x.break_end,
          })),
          scheduleUpdatedAt: d.schedule_updated_at,
        };
      }),
    });
  });

  return router;
};
