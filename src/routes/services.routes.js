'use strict';

// S1.1 Add medical services to the catalog
// S1.3 Archive (disable) and restore medical services

const express = require('express');
const { requireRole } = require('../auth');
const { conflict, notFound } = require('../utils/errors');
const { todayLocal } = require('../utils/validate');
const { trimOrNull, assertNoErrors, normalizeText } = require('../utils/validate');

const MAX_FEE = 100_000_000; // VND

function formatService(row) {
  return {
    id: row.id,
    name: row.name,
    specialtyId: row.specialty_id,
    specialtyName: row.specialty_name,
    durationMinutes: row.duration_minutes,
    fee: row.fee,
    description: row.description,
    status: row.status,
    createdAt: row.created_at,
    archivedAt: row.archived_at ?? null,
  };
}

const SELECT_SERVICE = `
  SELECT s.*, sp.name AS specialty_name
  FROM services s JOIN specialties sp ON sp.id = s.specialty_id`;

module.exports = function servicesRoutes(db) {
  const router = express.Router();

  // Public: services shown on the patient booking portal (active only).
  router.get('/', (req, res) => {
    const specialtyId = Number(req.query.specialtyId);
    const rows = Number.isInteger(specialtyId) && specialtyId > 0
      ? db.prepare(`${SELECT_SERVICE} WHERE s.status = 'active' AND s.specialty_id = ? ORDER BY sp.name, s.name`).all(specialtyId)
      : db.prepare(`${SELECT_SERVICE} WHERE s.status = 'active' ORDER BY sp.name, s.name`).all();
    res.json({ services: rows.map(formatService) });
  });

  // Admin: add a new service.
  router.post('/', requireRole('admin'), (req, res) => {
    const body = req.body ?? {};
    const errors = {};
    const name = trimOrNull(body.name);
    const specialtyId = Number(body.specialtyId);
    const duration = Number(body.durationMinutes);
    const fee = Number(body.fee);
    const description = trimOrNull(body.description);

    if (!name) errors.name = 'Service name is required.';
    else if (name.length < 2 || name.length > 120) errors.name = 'Service name must be 2–120 characters.';

    if (!body.specialtyId) errors.specialtyId = 'Specialty is required.';
    else if (!Number.isInteger(specialtyId) || !db.prepare('SELECT 1 FROM specialties WHERE id = ?').get(specialtyId)) {
      errors.specialtyId = 'Choose a valid specialty.';
    }

    if (body.durationMinutes === undefined || body.durationMinutes === '' || body.durationMinutes === null) {
      errors.durationMinutes = 'Duration is required.';
    } else if (!Number.isInteger(duration) || duration < 5 || duration > 480) {
      errors.durationMinutes = 'Duration must be a whole number between 5 and 480 minutes.';
    }

    if (body.fee === undefined || body.fee === '' || body.fee === null) errors.fee = 'Consultation fee is required.';
    else if (!Number.isInteger(fee) || fee < 0 || fee > MAX_FEE) {
      errors.fee = 'Fee must be a whole number of VND between 0 and 100,000,000.';
    }

    if (description && description.length > 500) errors.description = 'Description must be at most 500 characters.';
    assertNoErrors(errors);

    const duplicate = db
      .prepare('SELECT 1 FROM services WHERE name = ? COLLATE NOCASE AND specialty_id = ?')
      .get(name, specialtyId);
    if (duplicate) {
      throw conflict('This service already exists.', { name: 'A service with this name already exists in this specialty.' });
    }

    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO services (name, name_search, specialty_id, duration_minutes, fee, description, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(name, normalizeText(name), specialtyId, duration, fee, description, req.user.id);

    const row = db.prepare(`${SELECT_SERVICE} WHERE s.id = ?`).get(Number(lastInsertRowid));
    res.status(201).json({ service: formatService(row) });
  });

  // ---- S1.3 Archive / restore ----
  const loadService = (idParam) => {
    const id = Number(idParam);
    const row = Number.isInteger(id) && id > 0 ? db.prepare(`${SELECT_SERVICE} WHERE s.id = ?`).get(id) : null;
    if (!row) throw notFound('Service not found.');
    return row;
  };
  const upcomingBookings = (serviceId) =>
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM appointments WHERE service_id = ? AND status IN ('confirmed', 'checked_in') AND appt_date >= ?",
      )
      .get(serviceId, todayLocal()).n;

  // Hidden from the booking portal, search and new bookings; kept in the admin records.
  // Appointments that are already booked for this service are kept.
  router.post('/:id/archive', requireRole('admin'), (req, res) => {
    const row = loadService(req.params.id);
    if (row.status === 'archived') throw conflict('This service is already archived.');
    db.prepare("UPDATE services SET status = 'archived', archived_at = datetime('now'), archived_by = ? WHERE id = ?").run(
      req.user.id,
      row.id,
    );
    res.json({ service: formatService(loadService(row.id)), upcomingBookings: upcomingBookings(row.id) });
  });

  router.post('/:id/restore', requireRole('admin'), (req, res) => {
    const row = loadService(req.params.id);
    if (row.status === 'active') throw conflict('This service is already active.');
    db.prepare("UPDATE services SET status = 'active', archived_at = NULL, archived_by = NULL WHERE id = ?").run(row.id);
    res.json({ service: formatService(loadService(row.id)) });
  });

  return router;
};
