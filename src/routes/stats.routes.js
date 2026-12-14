'use strict';

// Small summary for the admin dashboard.

const express = require('express');
const { requireRole } = require('../auth');
const { todayLocal } = require('../utils/validate');
const { clock, toSqlUtc } = require('../utils/clock');

function startOfToday() {
  const d = clock.now();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

module.exports = function statsRoutes(db) {
  const router = express.Router();

  router.get('/', requireRole('admin'), (_req, res) => {
    const count = (sql) => db.prepare(sql).get().n;
    res.json({
      activeServices: count("SELECT COUNT(*) AS n FROM services WHERE status = 'active'"),
      specialties: count('SELECT COUNT(*) AS n FROM specialties'),
      doctors: count('SELECT COUNT(*) AS n FROM doctors'),
      doctorsWithoutSchedule: count(
        'SELECT COUNT(*) AS n FROM doctors d WHERE NOT EXISTS (SELECT 1 FROM doctor_schedules s WHERE s.doctor_id = d.id)',
      ),
      patients: count('SELECT COUNT(*) AS n FROM patients'),
      patientsToday: db
        .prepare('SELECT COUNT(*) AS n FROM patients WHERE created_at >= ?')
        .get(toSqlUtc(startOfToday())).n,
      appointmentsToday: db
        .prepare("SELECT COUNT(*) AS n FROM appointments WHERE appt_date = ? AND status <> 'cancelled'")
        .get(todayLocal()).n,
      checkedInNow: db
        .prepare("SELECT COUNT(*) AS n FROM appointments WHERE appt_date = ? AND status = 'checked_in'")
        .get(todayLocal()).n,
      upcomingWeek: db
        .prepare("SELECT COUNT(*) AS n FROM appointments WHERE appt_date > ? AND appt_date <= date(?, '+7 day') AND status = 'confirmed'")
        .get(todayLocal(), todayLocal()).n,
      emailsFailed: count("SELECT COUNT(*) AS n FROM email_log WHERE status = 'failed'"),
    });
  });

  return router;
};
