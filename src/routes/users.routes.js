'use strict';

// S2.4 Deactivate duplicate or invalid user accounts
//   AC: Given the Admin views a user account with no active upcoming appointments, when the Admin clicks
//       "Deactivate Account" and confirms, then the account status changes to "Inactive" and login access
//       is revoked (S5.1).

const express = require('express');
const { requireRole } = require('../auth');
const { transaction } = require('../db');
const { badRequest, conflict, notFound } = require('../utils/errors');
const { normalizeText, todayLocal } = require('../utils/validate');

const ROLES = ['admin', 'receptionist', 'doctor', 'patient'];
const STATUSES = ['active', 'inactive'];

module.exports = function usersRoutes(db) {
  const router = express.Router();
  router.use(requireRole('admin'));

  const SELECT_USER = `
    SELECT u.*, p.patient_code, d.id AS doctor_id, deact.full_name AS deactivated_by_name
    FROM users u
    LEFT JOIN patients p ON p.user_id = u.id
    LEFT JOIN doctors d ON d.user_id = u.id
    LEFT JOIN users deact ON deact.id = u.deactivated_by`;

  // Upcoming appointments that still need this account: as the patient or as the treating doctor.
  const upcomingStmt = db.prepare(`
    SELECT COUNT(*) AS n FROM appointments a
    JOIN patients p ON p.id = a.patient_id
    JOIN doctors d ON d.id = a.doctor_id
    WHERE (p.user_id = ? OR d.user_id = ?) AND a.status IN ('confirmed', 'checked_in') AND a.appt_date >= ?`);
  const upcomingCount = (userId) => upcomingStmt.get(userId, userId, todayLocal()).n;
  const hasWorkingHours = (doctorId) =>
    Boolean(doctorId && db.prepare('SELECT 1 FROM doctor_schedules WHERE doctor_id = ? LIMIT 1').get(doctorId));

  const format = (u, duplicateKeys = null) => ({
    id: u.id,
    fullName: u.full_name,
    email: u.email,
    phone: u.phone,
    role: u.role,
    patientCode: u.patient_code ?? null,
    status: u.is_active === 1 ? 'active' : 'inactive',
    createdAt: u.created_at,
    deactivatedAt: u.deactivated_at ?? null,
    deactivatedBy: u.deactivated_by_name ?? null,
    upcomingAppointments: upcomingCount(u.id),
    possibleDuplicate: duplicateKeys ? duplicateKeys.has(`${u.role}|${normalizeText(u.full_name)}`) : false,
  });

  const load = (idParam) => {
    const id = Number(idParam);
    const row = Number.isInteger(id) && id > 0 ? db.prepare(`${SELECT_USER} WHERE u.id = ?`).get(id) : null;
    if (!row) throw notFound('Account not found.');
    return row;
  };

  // List with filters. Accounts of the same role with the same name are flagged as possible duplicates.
  router.get('/', (req, res) => {
    const role = req.query.role ? String(req.query.role) : null;
    if (role && !ROLES.includes(role)) throw badRequest(`Role must be one of: ${ROLES.join(', ')}.`);
    const status = req.query.status ? String(req.query.status).toLowerCase() : null;
    if (status && !STATUSES.includes(status)) throw badRequest('Status must be active or inactive.');
    const q = String(req.query.q ?? '').trim();

    const all = db.prepare(`${SELECT_USER} ORDER BY u.role, u.full_name`).all();
    const seen = new Map();
    for (const u of all) {
      const key = `${u.role}|${normalizeText(u.full_name)}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    const duplicateKeys = new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k));

    const nq = normalizeText(q);
    const digits = q.replace(/\D/g, '');
    const rows = all.filter((u) => {
      if (role && u.role !== role) return false;
      if (status && (u.is_active === 1 ? 'active' : 'inactive') !== status) return false;
      if (!q) return true;
      return (
        normalizeText(u.full_name).includes(nq) ||
        (u.email && u.email.includes(q.toLowerCase())) ||
        (digits.length >= 3 && u.phone && u.phone.includes(digits)) ||
        (u.patient_code && u.patient_code === q.toUpperCase())
      );
    });
    res.json({
      total: rows.length,
      counts: {
        active: all.filter((u) => u.is_active === 1).length,
        inactive: all.filter((u) => u.is_active !== 1).length,
      },
      users: rows.map((u) => format(u, duplicateKeys)),
    });
  });

  router.post('/:id/deactivate', (req, res) => {
    const user = load(req.params.id);
    if (user.id === req.user.id) throw badRequest('You cannot deactivate your own account.');
    if (user.is_active !== 1) throw conflict('This account is already inactive.');
    const upcoming = upcomingCount(user.id);
    if (upcoming > 0) {
      throw conflict(
        `This account still has ${upcoming} upcoming appointment(s). Cancel or complete them before deactivating the account.`,
      );
    }
    if (user.role === 'doctor' && hasWorkingHours(user.doctor_id)) {
      throw conflict('Remove this doctor’s working hours on the Doctor schedules page first, so patients can no longer book them.');
    }
    const sessionsRevoked = transaction(db, () => {
      db.prepare("UPDATE users SET is_active = 0, deactivated_at = datetime('now'), deactivated_by = ? WHERE id = ?").run(
        req.user.id,
        user.id,
      );
      // Revoke login right away: every open session of this account ends now.
      return Number(db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id).changes);
    });
    res.json({ user: format(load(user.id)), sessionsRevoked });
  });

  router.post('/:id/reactivate', (req, res) => {
    const user = load(req.params.id);
    if (user.is_active === 1) throw conflict('This account is already active.');
    db.prepare('UPDATE users SET is_active = 1, deactivated_at = NULL, deactivated_by = NULL WHERE id = ?').run(user.id);
    res.json({ user: format(load(user.id)) });
  });

  return router;
};
