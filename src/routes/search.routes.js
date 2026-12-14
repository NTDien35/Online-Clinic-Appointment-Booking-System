'use strict';

// S4.1 Search doctors and services by keyword (doctor name, specialty, symptom)
// S4.2 Filter doctors by specialty, fee and available date

const express = require('express');
const { badRequest } = require('../utils/errors');
const { normalizeText, isValidDate, todayLocal } = require('../utils/validate');
const { clock } = require('../utils/clock');
const { buildCalendar, addDays } = require('../lib/slots');
const { bookedSlots } = require('../lib/appointments');
const { matchSymptoms } = require('../lib/symptoms');

const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => '\\' + c);

module.exports = function searchRoutes(db) {
  const router = express.Router();

  router.get('/', (req, res) => {
    const started = process.hrtime.bigint();
    const q = String(req.query.q ?? '').trim().slice(0, 100);
    const nq = normalizeText(q);
    const tokens = nq.split(' ').filter(Boolean);

    // ---- filters ----
    const specialtyId = req.query.specialtyId ? Number(req.query.specialtyId) : null;
    const maxFee = req.query.maxFee ? Number(req.query.maxFee) : null;
    const date = req.query.date ? String(req.query.date) : null;
    if (specialtyId !== null && !(Number.isInteger(specialtyId) && specialtyId > 0)) throw badRequest('Invalid specialty filter.');
    if (maxFee !== null && !(Number.isFinite(maxFee) && maxFee >= 0)) throw badRequest('Invalid fee filter.');
    if (date !== null && (!isValidDate(date) || date < todayLocal())) throw badRequest('Choose today or a future date.');

    // ---- what the keywords match ----
    const specialties = db.prepare('SELECT id, name FROM specialties').all();
    const specialtyHits = new Set(
      tokens.length ? specialties.filter((s) => normalizeText(s.name).includes(nq)).map((s) => s.id) : [],
    );
    const symptomHits = matchSymptoms(db, nq);
    const symptomSpecialties = new Set(symptomHits.map((h) => h.specialtyId));

    // ---- doctors ----
    const dWhere = [];
    const dParams = [];
    if (tokens.length) {
      const or = ['(' + tokens.map(() => "d.name_search LIKE ? ESCAPE '\\'").join(' AND ') + ')'];
      dParams.push(...tokens.map((t) => `%${escapeLike(t)}%`));
      const ids = [...new Set([...specialtyHits, ...symptomSpecialties])];
      if (ids.length) or.push(`d.specialty_id IN (${ids.map(() => '?').join(',')})`);
      dParams.push(...ids);
      dWhere.push(`(${or.join(' OR ')})`);
    }
    if (specialtyId) {
      dWhere.push('d.specialty_id = ?');
      dParams.push(specialtyId);
    }
    if (maxFee !== null) {
      dWhere.push('d.consultation_fee <= ?');
      dParams.push(maxFee);
    }
    const doctorRows = db
      .prepare(
        `SELECT d.*, sp.name AS specialty_name FROM doctors d JOIN specialties sp ON sp.id = d.specialty_id
         ${dWhere.length ? `WHERE ${dWhere.join(' AND ')}` : ''} ORDER BY d.full_name`,
      )
      .all(...dParams);

    const now = clock.now();
    const today = todayLocal(now);
    const scheduleStmt = db.prepare('SELECT * FROM doctor_schedules WHERE doctor_id = ?');
    let doctors = doctorRows.map((d) => {
      const schedule = scheduleStmt.all(d.id);
      const horizon = 14;
      const cal = buildCalendar(schedule, d.slot_minutes, today, horizon, now, bookedSlots(db, d.id, today, addDays(today, horizon)));
      let next = null;
      for (const day of cal) {
        const s = day.slots.find((x) => x.status === 'available');
        if (s) {
          next = { date: day.date, start: s.start };
          break;
        }
      }
      let freeOnDate = null;
      if (date) {
        const dayCal = buildCalendar(schedule, d.slot_minutes, date, 1, now, bookedSlots(db, d.id, date, date));
        freeOnDate = dayCal[0] ? dayCal[0].slots.filter((s) => s.status === 'available').length : 0;
      }
      const matchedBy = !tokens.length
        ? null
        : tokens.every((t) => d.name_search.includes(t))
          ? 'name'
          : specialtyHits.has(d.specialty_id)
            ? 'specialty'
            : 'symptom';
      return {
        id: d.id,
        fullName: d.full_name,
        title: d.title,
        specialtyId: d.specialty_id,
        specialtyName: d.specialty_name,
        yearsExperience: d.years_experience,
        consultationFee: d.consultation_fee,
        slotMinutes: d.slot_minutes,
        nextAvailable: next,
        freeSlotsOnDate: freeOnDate,
        matchedBy,
      };
    });
    if (date) doctors = doctors.filter((d) => d.freeSlotsOnDate > 0);

    // ---- services (active only) ----
    const sWhere = ["s.status = 'active'"];
    const sParams = [];
    if (tokens.length) {
      const or = ['(' + tokens.map(() => "s.name_search LIKE ? ESCAPE '\\'").join(' AND ') + ')'];
      sParams.push(...tokens.map((t) => `%${escapeLike(t)}%`));
      const ids = [...new Set([...specialtyHits, ...symptomSpecialties])];
      if (ids.length) or.push(`s.specialty_id IN (${ids.map(() => '?').join(',')})`);
      sParams.push(...ids);
      sWhere.push(`(${or.join(' OR ')})`);
    }
    if (specialtyId) {
      sWhere.push('s.specialty_id = ?');
      sParams.push(specialtyId);
    }
    if (maxFee !== null) {
      sWhere.push('s.fee <= ?');
      sParams.push(maxFee);
    }
    const services = db
      .prepare(
        `SELECT s.*, sp.name AS specialty_name FROM services s JOIN specialties sp ON sp.id = s.specialty_id
         WHERE ${sWhere.join(' AND ')} ORDER BY sp.name, s.name`,
      )
      .all(...sParams)
      .map((s) => ({
        id: s.id,
        name: s.name,
        specialtyId: s.specialty_id,
        specialtyName: s.specialty_name,
        durationMinutes: s.duration_minutes,
        fee: s.fee,
        description: s.description,
      }));

    const symptomMatches = [...symptomSpecialties].map((id) => ({
      specialtyId: id,
      specialtyName: specialties.find((s) => s.id === id)?.name,
      keywords: symptomHits.filter((h) => h.specialtyId === id).map((h) => h.keyword),
    }));

    res.json({
      query: q,
      filters: { specialtyId, maxFee, date },
      doctors,
      services,
      symptomMatches,
      tookMs: Math.round((Number(process.hrtime.bigint() - started) / 1e6) * 100) / 100,
    });
  });

  return router;
};
