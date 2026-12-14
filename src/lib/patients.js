'use strict';

const { conflict, badRequest } = require('../utils/errors');
const { transaction } = require('../db');
const {
  normalizeText,
  normalizePhone,
  isValidPhone,
  isValidEmail,
  isValidDate,
  todayLocal,
  trimOrNull,
} = require('../utils/validate');

const GENDERS = ['male', 'female', 'other'];
const STAFF_SOURCES = ['walk-in', 'phone-in'];

/**
 * Validates patient details (used by S2.1 receptionist form and S5.1 online registration).
 * Returns { data, errors } — errors is a { field: message } map.
 */
function validatePatientInput(body, { allowedSources = STAFF_SOURCES } = {}) {
  const errors = {};
  const fullName = trimOrNull(body.fullName);
  const phone = normalizePhone(body.phone);
  const dob = trimOrNull(body.dob);
  const gender = trimOrNull(body.gender);
  const email = trimOrNull(body.email)?.toLowerCase() ?? null;
  const address = trimOrNull(body.address);
  const source = trimOrNull(body.source) ?? allowedSources[0];

  if (!fullName) errors.fullName = 'Full name is required.';
  else if (fullName.length < 2 || fullName.length > 100) errors.fullName = 'Full name must be 2–100 characters.';

  if (!phone) errors.phone = 'Phone number is required.';
  else if (!isValidPhone(phone)) errors.phone = 'Enter a valid 10-digit phone number, e.g. 0901234567.';

  if (!dob) errors.dob = 'Date of birth is required.';
  else if (!isValidDate(dob)) errors.dob = 'Enter a valid date of birth.';
  else if (dob > todayLocal()) errors.dob = 'Date of birth cannot be in the future.';
  else if (dob < '1900-01-01') errors.dob = 'Enter a valid date of birth.';

  if (!gender) errors.gender = 'Gender is required.';
  else if (!GENDERS.includes(gender)) errors.gender = 'Gender must be male, female or other.';

  if (email && !isValidEmail(email)) errors.email = 'Enter a valid email address.';
  if (address && address.length > 255) errors.address = 'Address is too long.';
  if (!allowedSources.includes(source)) errors.source = `Source must be one of: ${allowedSources.join(', ')}.`;

  return { data: { fullName, phone, dob, gender, email, address, source }, errors };
}

function calcAge(dob, today = todayLocal()) {
  const [by, bm, bd] = dob.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age;
}

function formatPatient(row) {
  return {
    id: row.id,
    code: row.patient_code,
    fullName: row.full_name,
    phone: row.phone,
    dob: row.dob,
    age: calcAge(row.dob),
    gender: row.gender,
    email: row.email,
    address: row.address,
    source: row.source,
    allergies: row.allergies ?? null,
    medicalNotes: row.medical_notes ?? null,
    hasAccount: row.user_id !== null && row.user_id !== undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? null,
  };
}

/**
 * S2.3 Updates contact details and basic medical notes.
 * If the patient has an online account, its login phone/email are kept in sync.
 */
function updatePatient(db, row, body, userId) {
  const errors = {};
  const phone = normalizePhone(body.phone);
  const email = trimOrNull(body.email)?.toLowerCase() ?? null;
  const address = trimOrNull(body.address);
  const allergies = trimOrNull(body.allergies);
  const medicalNotes = trimOrNull(body.medicalNotes);

  if (!phone) errors.phone = 'Phone number is required.';
  else if (!isValidPhone(phone)) errors.phone = 'Enter a valid 10-digit phone number, e.g. 0901234567.';
  if (email && !isValidEmail(email)) errors.email = 'Enter a valid email address.';
  if (address && address.length > 255) errors.address = 'Address is too long (255 characters max).';
  if (allergies && allergies.length > 500) errors.allergies = 'Keep allergy notes under 500 characters.';
  if (medicalNotes && medicalNotes.length > 2000) errors.medicalNotes = 'Keep medical notes under 2,000 characters.';
  if (Object.keys(errors).length) throw badRequest('Please correct the highlighted fields.', errors);

  const other = db.prepare('SELECT patient_code, full_name FROM patients WHERE phone = ? AND id <> ?').get(phone, row.id);
  if (other) {
    throw conflict('This phone number belongs to another patient.', {
      phone: `Already used by ${other.patient_code} – ${other.full_name}.`,
    });
  }
  if (row.user_id) {
    if (db.prepare('SELECT 1 FROM users WHERE phone = ? AND id <> ?').get(phone, row.user_id)) {
      throw conflict('This phone number is used by another account.', { phone: 'Another account already logs in with this number.' });
    }
    if (email && db.prepare('SELECT 1 FROM users WHERE email = ? AND id <> ?').get(email, row.user_id)) {
      throw conflict('This email is used by another account.', { email: 'Another account already uses this email.' });
    }
  }

  transaction(db, () => {
    db.prepare(
      `UPDATE patients SET phone = ?, email = ?, address = ?, allergies = ?, medical_notes = ?,
         updated_at = datetime('now'), updated_by = ? WHERE id = ?`,
    ).run(phone, email, address, allergies, medicalNotes, userId, row.id);
    if (row.user_id) {
      db.prepare('UPDATE users SET phone = ?, email = COALESCE(?, email) WHERE id = ?').run(phone, email, row.user_id);
    }
  });
  return findById(db, row.id);
}

const findByPhone = (db, phone) => db.prepare('SELECT * FROM patients WHERE phone = ?').get(phone);
const findById = (db, id) => db.prepare('SELECT * FROM patients WHERE id = ?').get(id);

/** Inserts a patient and assigns the readable code PT000001, PT000002, ... */
function insertPatient(db, data, { createdBy = null, userId = null } = {}) {
  const existing = findByPhone(db, data.phone);
  if (existing) {
    throw conflict('This phone number is already registered.', {
      phone: `A patient with this phone number already exists (${existing.patient_code} – ${existing.full_name}).`,
    });
  }
  const { lastInsertRowid } = db
    .prepare(
      `INSERT INTO patients (full_name, name_search, phone, dob, gender, email, address, source, user_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      data.fullName,
      normalizeText(data.fullName),
      data.phone,
      data.dob,
      data.gender,
      data.email,
      data.address,
      data.source,
      userId,
      createdBy,
    );
  const id = Number(lastInsertRowid);
  db.prepare("UPDATE patients SET patient_code = printf('PT%06d', id) WHERE id = ?").run(id);
  return findById(db, id);
}

const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => '\\' + c);

/**
 * S2.2 Search by name (accent-insensitive, every word must match), phone (partial digits) or patient ID.
 * An empty query returns the most recently registered patients.
 */
function searchPatients(db, rawQuery, limit = 50) {
  const q = String(rawQuery ?? '').trim().slice(0, 100);
  if (!q) {
    return db.prepare('SELECT * FROM patients ORDER BY id DESC LIMIT 20').all().map(formatPatient);
  }

  const conditions = [];
  const params = [];

  const tokens = normalizeText(q).split(' ').filter(Boolean);
  if (tokens.length) {
    conditions.push('(' + tokens.map(() => "name_search LIKE ? ESCAPE '\\'").join(' AND ') + ')');
    params.push(...tokens.map((t) => `%${escapeLike(t)}%`));
  }

  const phoneDigits = normalizePhone(q).replace(/\D/g, '');
  if (phoneDigits.length >= 3 && /^[\d\s.+\-()]+$/.test(q)) {
    conditions.push('phone LIKE ?');
    params.push(`%${phoneDigits}%`);
  }

  const code = q.match(/^pt-?0*(\d{1,9})$/i);
  if (code) {
    conditions.push('id = ?');
    params.push(Number(code[1]));
  }

  const sql = `SELECT * FROM patients WHERE ${conditions.join(' OR ')}
               ORDER BY (phone = ?) DESC, full_name COLLATE NOCASE LIMIT ?`;
  return db
    .prepare(sql)
    .all(...params, phoneDigits, limit)
    .map(formatPatient);
}

module.exports = {
  GENDERS,
  STAFF_SOURCES,
  validatePatientInput,
  insertPatient,
  updatePatient,
  formatPatient,
  findByPhone,
  findById,
  searchPatients,
  calcAge,
};
