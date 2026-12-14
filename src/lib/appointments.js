'use strict';

// S3.1 Book & lock a slot · S3.2 Check in / complete · S3.3 Reschedule / cancel
// All rules about appointments live here so the API routes stay thin.

const config = require('../config');
const { transaction } = require('../db');
const { badRequest, conflict, forbidden, HttpError } = require('../utils/errors');
const { isValidDate, isValidTime, todayLocal, trimOrNull } = require('../utils/validate');
const { clock, localDateTime, toSqlUtc } = require('../utils/clock');
const { addDays, slotsForRow, weekdayOf } = require('./slots');
const { calcAge } = require('./patients');

const STATUS_LABEL = {
  confirmed: 'Confirmed',
  checked_in: 'Checked-In',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

const SELECT = `
  SELECT a.*,
         p.patient_code, p.full_name AS patient_name, p.phone AS patient_phone, p.email AS patient_email,
         p.dob AS patient_dob, p.gender AS patient_gender, p.allergies AS patient_allergies,
         d.full_name AS doctor_name, d.title AS doctor_title, d.specialty_id,
         sp.name AS specialty_name,
         s.name AS service_name, s.fee AS service_fee, d.consultation_fee
  FROM appointments a
  JOIN patients p ON p.id = a.patient_id
  JOIN doctors d ON d.id = a.doctor_id
  JOIN specialties sp ON sp.id = d.specialty_id
  LEFT JOIN services s ON s.id = a.service_id`;

const startOf = (row) => localDateTime(row.appt_date, row.start_time);

/** Whether a patient may still reschedule/cancel (S3.3: at least 4 hours before the start). */
function changeWindow(row, now = clock.now()) {
  if (row.status !== 'confirmed') {
    return { allowed: false, reason: `This appointment is ${STATUS_LABEL[row.status].toLowerCase()}.` };
  }
  const hoursLeft = (startOf(row) - now) / 3_600_000;
  if (hoursLeft < config.booking.changeCutoffHours) {
    return {
      allowed: false,
      reason: `Changes close ${config.booking.changeCutoffHours} hours before the visit. Please call the clinic on ${config.clinic.phone}.`,
    };
  }
  return { allowed: true, reason: null };
}

function format(row, { now = clock.now() } = {}) {
  const window = changeWindow(row, now);
  return {
    id: row.id,
    code: row.code,
    date: row.appt_date,
    start: row.start_time,
    end: row.end_time,
    status: row.status,
    statusLabel: STATUS_LABEL[row.status],
    symptoms: row.symptoms,
    consultationNotes: row.consultation_notes,
    bookedVia: row.booked_via,
    rescheduleCount: row.reschedule_count,
    cancelReason: row.cancel_reason,
    createdAt: row.created_at,
    checkedInAt: row.checked_in_at,
    completedAt: row.completed_at,
    cancelledAt: row.cancelled_at,
    canChange: window.allowed,
    changeBlockedReason: window.reason,
    patient: {
      id: row.patient_id,
      code: row.patient_code,
      fullName: row.patient_name,
      phone: row.patient_phone,
      email: row.patient_email,
      age: row.patient_dob ? calcAge(row.patient_dob) : null,
      gender: row.patient_gender,
      allergies: row.patient_allergies,
    },
    doctor: {
      id: row.doctor_id,
      fullName: row.doctor_name,
      title: row.doctor_title,
      specialtyId: row.specialty_id,
      specialtyName: row.specialty_name,
      consultationFee: row.consultation_fee,
    },
    service: row.service_id ? { id: row.service_id, name: row.service_name, fee: row.service_fee } : null,
  };
}

const getRow = (db, id) => db.prepare(`${SELECT} WHERE a.id = ?`).get(id);

function logEvent(db, appointmentId, event, userId, detail = null) {
  db.prepare('INSERT INTO appointment_events (appointment_id, event, detail, user_id) VALUES (?, ?, ?, ?)').run(
    appointmentId,
    event,
    detail,
    userId ?? null,
  );
}

/** Set of "YYYY-MM-DD HH:MM" keys for active appointments of a doctor in a date range. */
function bookedSlots(db, doctorId, fromDate, toDate, excludeId = 0) {
  const rows = db
    .prepare(
      `SELECT appt_date, start_time FROM appointments
       WHERE doctor_id = ? AND appt_date BETWEEN ? AND ? AND status <> 'cancelled' AND id <> ?`,
    )
    .all(doctorId, fromDate, toDate, excludeId);
  return new Set(rows.map((r) => `${r.appt_date} ${r.start_time}`));
}

/**
 * Checks that (date, start) is a real, future, bookable slot for the doctor.
 * Returns { end }. Throws 400 with field errors otherwise.
 */
function validateSlot(db, doctor, date, start, now = clock.now()) {
  if (!isValidDate(date)) throw badRequest('Choose a date for the appointment.', { date: 'Choose a valid date.' });
  if (!isValidTime(start)) throw badRequest('Choose a time slot.', { start: 'Choose a valid time slot.' });

  const today = todayLocal(now);
  const lastDay = addDays(today, config.booking.windowDays);
  if (date > lastDay) {
    throw badRequest(`Appointments can be booked up to ${config.booking.windowDays} days ahead.`, {
      date: `Choose a date before ${lastDay}.`,
    });
  }
  if (localDateTime(date, start) <= now) {
    throw badRequest('This time has already passed. Choose a later slot.', { start: 'This slot is in the past.' });
  }

  const row = db
    .prepare('SELECT * FROM doctor_schedules WHERE doctor_id = ? AND weekday = ?')
    .get(doctor.id, weekdayOf(date));
  const slot = row ? slotsForRow(row, doctor.slot_minutes).find((s) => s.start === start) : null;
  if (!slot) {
    throw badRequest(`Dr. ${doctor.full_name} does not have a ${start} slot on that day.`, {
      start: 'This is not one of the doctor’s time slots.',
    });
  }
  return { end: slot.end };
}

/** A patient cannot hold two active appointments that overlap in time. */
function assertPatientFree(db, patientId, date, start, end, excludeId = 0) {
  const clash = db
    .prepare(
      `SELECT a.code, a.start_time, d.full_name AS doctor_name FROM appointments a JOIN doctors d ON d.id = a.doctor_id
       WHERE a.patient_id = ? AND a.appt_date = ? AND a.status IN ('confirmed', 'checked_in')
         AND a.start_time < ? AND a.end_time > ? AND a.id <> ?`,
    )
    .get(patientId, date, end, start, excludeId);
  if (clash) {
    throw conflict(`The patient already has appointment ${clash.code} with Dr. ${clash.doctor_name} at ${clash.start_time} that day.`);
  }
}

const isSlotLockError = (err) => /UNIQUE constraint failed: appointments\.doctor_id/.test(err.message);
const slotTaken = () =>
  conflict('Sorry, this time slot was just booked by someone else. Please choose another time.', {
    start: 'This slot is no longer available.',
  });

function loadDoctor(db, doctorId) {
  const id = Number(doctorId);
  const doctor = Number.isInteger(id) && id > 0 ? db.prepare('SELECT * FROM doctors WHERE id = ?').get(id) : null;
  if (!doctor) throw badRequest('Choose a doctor.', { doctorId: 'Choose a valid doctor.' });
  return doctor;
}

/** S3.1 Creates a Confirmed appointment and locks the slot. */
function book(db, { patientId, doctorId, serviceId, date, start, symptoms, bookedVia, userId }) {
  const fields = {};
  const doctor = loadDoctor(db, doctorId);
  const notes = trimOrNull(symptoms);
  if (!notes) fields.symptoms = 'Describe the symptoms or reason for the visit.';
  else if (notes.length > 1000) fields.symptoms = 'Keep it under 1,000 characters.';

  let service = null;
  if (serviceId !== undefined && serviceId !== null && serviceId !== '') {
    service = db.prepare("SELECT * FROM services WHERE id = ? AND status = 'active'").get(Number(serviceId));
    if (!service) fields.serviceId = 'Choose a valid service.';
    else if (service.specialty_id !== doctor.specialty_id) fields.serviceId = 'This service is not offered by the chosen doctor’s specialty.';
  }
  if (Object.keys(fields).length) throw badRequest('Please correct the highlighted fields.', fields);

  const patient = db.prepare('SELECT * FROM patients WHERE id = ?').get(Number(patientId));
  if (!patient) throw badRequest('Choose a patient.', { patientId: 'Choose a valid patient.' });

  const { end } = validateSlot(db, doctor, date, start);
  const nowSql = toSqlUtc(clock.now());

  try {
    return transaction(db, () => {
      assertPatientFree(db, patient.id, date, start, end);
      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO appointments (patient_id, doctor_id, service_id, appt_date, start_time, end_time, status, symptoms,
             booked_via, booked_by, scheduled_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?, ?, ?)`,
        )
        .run(patient.id, doctor.id, service ? service.id : null, date, start, end, notes, bookedVia, userId, nowSql, nowSql);
      const id = Number(lastInsertRowid);
      db.prepare("UPDATE appointments SET code = printf('AP%06d', id) WHERE id = ?").run(id);
      logEvent(db, id, 'booked', userId, `${date} ${start}`);
      return getRow(db, id);
    });
  } catch (err) {
    if (isSlotLockError(err)) throw slotTaken();
    throw err;
  }
}

/** S3.3 Moves a confirmed appointment to another free slot of the same doctor. */
function reschedule(db, row, { date, start, userId, enforceCutoff }) {
  if (row.status !== 'confirmed') throw conflict(`Only confirmed appointments can be rescheduled (this one is ${STATUS_LABEL[row.status]}).`);
  if (enforceCutoff) {
    const window = changeWindow(row);
    if (!window.allowed) throw new HttpError(409, window.reason);
  }
  if (date === row.appt_date && start === row.start_time) {
    throw badRequest('Choose a different time from the current one.', { start: 'This is the current time.' });
  }
  const doctor = db.prepare('SELECT * FROM doctors WHERE id = ?').get(row.doctor_id);
  const { end } = validateSlot(db, doctor, date, start);

  try {
    return transaction(db, () => {
      assertPatientFree(db, row.patient_id, date, start, end, row.id);
      // Moving the row frees the old slot and takes the new one in a single statement.
      db.prepare(
        `UPDATE appointments SET appt_date = ?, start_time = ?, end_time = ?, reschedule_count = reschedule_count + 1,
           scheduled_at = ?, reminder_sent_at = NULL WHERE id = ?`,
      ).run(date, start, end, toSqlUtc(clock.now()), row.id);
      logEvent(db, row.id, 'rescheduled', userId, `${row.appt_date} ${row.start_time} → ${date} ${start}`);
      return getRow(db, row.id);
    });
  } catch (err) {
    if (isSlotLockError(err)) throw slotTaken();
    throw err;
  }
}

/** S3.3 Cancels and releases the slot (the unique slot index ignores cancelled rows). */
function cancel(db, row, { reason, userId, enforceCutoff }) {
  if (row.status !== 'confirmed') throw conflict(`Only confirmed appointments can be cancelled (this one is ${STATUS_LABEL[row.status]}).`);
  if (enforceCutoff) {
    const window = changeWindow(row);
    if (!window.allowed) throw new HttpError(409, window.reason);
  }
  const why = trimOrNull(reason);
  if (why && why.length > 300) throw badRequest('Reason is too long.', { reason: 'Keep it under 300 characters.' });
  return transaction(db, () => {
    db.prepare(
      `UPDATE appointments SET status = 'cancelled', cancel_reason = ?, cancelled_by = ?, cancelled_at = ? WHERE id = ?`,
    ).run(why, userId, toSqlUtc(clock.now()), row.id);
    logEvent(db, row.id, 'cancelled', userId, why);
    return getRow(db, row.id);
  });
}

/** S3.2 Front desk checks the patient in on the day of the visit. */
function checkIn(db, row, { userId }) {
  if (row.status !== 'confirmed') throw conflict(`Only confirmed appointments can be checked in (this one is ${STATUS_LABEL[row.status]}).`);
  if (row.appt_date !== todayLocal()) throw conflict('Patients can only be checked in on the day of their appointment.');
  return transaction(db, () => {
    db.prepare(`UPDATE appointments SET status = 'checked_in', checked_in_at = ? WHERE id = ?`).run(toSqlUtc(clock.now()), row.id);
    logEvent(db, row.id, 'checked_in', userId);
    return getRow(db, row.id);
  });
}

/** S3.2 Marks a checked-in visit as completed, with optional consultation notes. */
function complete(db, row, { userId, notes }) {
  if (row.status !== 'checked_in') {
    throw conflict(
      row.status === 'confirmed'
        ? 'Check the patient in before completing the appointment.'
        : `Only checked-in appointments can be completed (this one is ${STATUS_LABEL[row.status]}).`,
    );
  }
  const text = trimOrNull(notes);
  if (text && text.length > 2000) throw badRequest('Notes are too long.', { notes: 'Keep it under 2,000 characters.' });
  return transaction(db, () => {
    db.prepare(`UPDATE appointments SET status = 'completed', completed_at = ?, consultation_notes = ? WHERE id = ?`).run(
      toSqlUtc(clock.now()),
      text,
      row.id,
    );
    logEvent(db, row.id, 'completed', userId);
    return getRow(db, row.id);
  });
}

/** Who may see/act on an appointment. */
function assertCanView(db, user, row) {
  if (['admin', 'receptionist'].includes(user.role)) return;
  if (user.role === 'doctor' && user.doctorId === row.doctor_id) return;
  if (user.role === 'patient' && user.patientId === row.patient_id) return;
  throw forbidden('You do not have access to this appointment.');
}

module.exports = {
  STATUS_LABEL,
  SELECT,
  format,
  getRow,
  bookedSlots,
  changeWindow,
  book,
  reschedule,
  cancel,
  checkIn,
  complete,
  assertCanView,
  startOf,
};
