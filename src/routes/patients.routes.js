'use strict';

// S2.1 Register walk-in and phone-in patients
// S2.2 Search patient records by name, phone, or ID
// S2.3 Update patient contact information and medical notes

const express = require('express');
const { requireRole } = require('../auth');
const { notFound } = require('../utils/errors');
const { assertNoErrors } = require('../utils/validate');
const {
  validatePatientInput,
  insertPatient,
  updatePatient,
  formatPatient,
  findById,
  searchPatients,
} = require('../lib/patients');

const A = require('../lib/appointments');

module.exports = function patientsRoutes(db) {
  const router = express.Router();
  const staffOnly = requireRole('receptionist', 'admin');

  // S2.2 Patient Directory search: ?q=<name | phone | patient ID>
  router.get('/', staffOnly, (req, res) => {
    const started = process.hrtime.bigint();
    const patients = searchPatients(db, req.query.q);
    const tookMs = Number(process.hrtime.bigint() - started) / 1e6;
    res.json({ patients, count: patients.length, tookMs: Math.round(tookMs * 100) / 100 });
  });

  // S2.1 Create a walk-in / phone-in patient profile.
  router.post('/', staffOnly, (req, res) => {
    const { data, errors } = validatePatientInput(req.body ?? {});
    assertNoErrors(errors);
    const row = insertPatient(db, data, { createdBy: req.user.id });
    res.status(201).json({ patient: formatPatient(row) });
  });

  // Logged-in patient's own record (patient dashboard).
  router.get('/me', requireRole('patient'), (req, res) => {
    const row = db.prepare('SELECT * FROM patients WHERE user_id = ?').get(req.user.id);
    if (!row) throw notFound('Patient profile not found.');
    res.json({ patient: formatPatient(row) });
  });

  const loadPatient = (req) => {
    const id = Number(req.params.id);
    const row = Number.isInteger(id) && id > 0 ? findById(db, id) : null;
    if (!row) throw notFound('Patient not found.');
    return row;
  };

  router.get('/:id', staffOnly, (req, res) => {
    res.json({ patient: formatPatient(loadPatient(req)) });
  });

  // S2.3 Save Changes on the patient profile.
  router.put('/:id', staffOnly, (req, res) => {
    const updated = updatePatient(db, loadPatient(req), req.body ?? {}, req.user.id);
    res.json({ patient: formatPatient(updated) });
  });

  // Appointment history shown on the patient profile (S2.2 "profile and appointment history").
  router.get('/:id/appointments', staffOnly, (req, res) => {
    const row = loadPatient(req);
    const rows = db.prepare(`${A.SELECT} WHERE a.patient_id = ? ORDER BY a.appt_date DESC, a.start_time DESC`).all(row.id);
    res.json({ appointments: rows.map((r) => A.format(r)) });
  });

  return router;
};
