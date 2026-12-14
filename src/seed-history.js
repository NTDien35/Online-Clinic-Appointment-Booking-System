'use strict';

// Demo appointment history: ~120 extra patients and appointments from about 11 weeks ago
// to 2 weeks ahead, following each doctor's real working hours. Uses a fixed random seed,
// so every reset produces the same-looking clinic.

const { transaction } = require('./db');
const { insertPatient } = require('./lib/patients');
const { slotsForRow, addDays, weekdayOf } = require('./lib/slots');
const { todayLocal } = require('./utils/validate');
const { clock, localDateTime, toSqlUtc } = require('./utils/clock');

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FAMILY = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Huỳnh', 'Phan', 'Vũ', 'Võ', 'Đặng', 'Bùi', 'Đỗ', 'Hồ', 'Ngô', 'Dương', 'Lý', 'Trương', 'Đinh', 'Mai'];
const MALE_MID = ['Văn', 'Minh', 'Quốc', 'Đức', 'Hữu', 'Gia', 'Thanh', 'Công'];
const FEMALE_MID = ['Thị', 'Ngọc', 'Thu', 'Thanh', 'Kim', 'Bảo', 'Phương', 'Mỹ'];
const MALE_GIVEN = ['An', 'Bình', 'Cường', 'Duy', 'Hải', 'Hiếu', 'Huy', 'Khánh', 'Khoa', 'Long', 'Nam', 'Nhân', 'Phong', 'Phúc', 'Quân', 'Tài', 'Thắng', 'Trung', 'Tuấn', 'Vinh'];
const FEMALE_GIVEN = ['Anh', 'Châu', 'Dung', 'Giang', 'Hà', 'Hạnh', 'Hằng', 'Hoa', 'Lan', 'Linh', 'My', 'Nga', 'Ngân', 'Nhi', 'Oanh', 'Quỳnh', 'Tâm', 'Thảo', 'Trang', 'Uyên', 'Vy', 'Yến'];

const SYMPTOMS = {
  'General Medicine': ['Fever and sore throat for 2 days', 'Persistent cough at night', 'Headache and tiredness', 'Annual health check-up', 'Stomach ache after meals', 'Sốt nhẹ, đau đầu 3 ngày'],
  Pediatrics: ['Child has a fever of 38.5°C', 'Runny nose and cough for a week', 'Vaccination schedule check', 'Baby not eating well', 'Bé ho và sổ mũi'],
  Dermatology: ['Acne on face and back', 'Itchy rash on arms', 'Dry, flaky skin patches', 'Skin allergy after new cosmetics', 'Nổi mẩn ngứa'],
  Cardiology: ['Chest pain when climbing stairs', 'Palpitations in the evening', 'High blood pressure follow-up', 'Shortness of breath', 'Tái khám huyết áp'],
  'Obstetrics & Gynecology': ['Prenatal check-up, week 20', 'Irregular periods', 'Prenatal check-up, week 32', 'Khám thai định kỳ'],
  'Ear, Nose & Throat': ['Blocked nose and sinus pain', 'Earache on the left side', 'Sore throat for a week'],
  Dentistry: ['Toothache, lower right', 'Bleeding gums', 'Routine cleaning'],
  Ophthalmology: ['Blurred vision when reading', 'Red, itchy eyes', 'Glasses prescription check'],
};
const NOTES = ['Advised rest and fluids; review in one week if not better.', 'Prescribed medication for 5 days.', 'Results normal. No follow-up needed.', 'Referred for further tests.', 'Follow-up visit in 1 month.'];

// More bookings in the late morning and mid afternoon — gives the peak-hour chart a shape.
const HOUR_WEIGHT = { 7: 0.5, 8: 0.9, 9: 1.35, 10: 1.25, 11: 0.8, 12: 0.4, 13: 0.75, 14: 1.15, 15: 1.05, 16: 0.7, 17: 0.5 };

function seedDemoHistory(db, { seed = 20261210 } = {}) {
  const rand = rng(seed);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const now = clock.now();
  const today = todayLocal(now);

  return transaction(db, () => {
    // ---- extra patients ----
    const receptionist = db.prepare("SELECT id FROM users WHERE role = 'receptionist' ORDER BY id LIMIT 1").get();
    const usedPhones = new Set(db.prepare('SELECT phone FROM patients').all().map((r) => r.phone));
    let created = 0;
    for (let i = 0; i < 120; i++) {
      const female = rand() < 0.55;
      const fullName = `${pick(FAMILY)} ${pick(female ? FEMALE_MID : MALE_MID)} ${pick(female ? FEMALE_GIVEN : MALE_GIVEN)}`;
      let phone;
      do phone = `09${String(Math.floor(rand() * 1e8)).padStart(8, '0')}`;
      while (usedPhones.has(phone));
      usedPhones.add(phone);
      const year = 1950 + Math.floor(rand() * 71);
      const dob = `${year}-${String(1 + Math.floor(rand() * 12)).padStart(2, '0')}-${String(1 + Math.floor(rand() * 28)).padStart(2, '0')}`;
      const ascii = fullName.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().split(' ');
      const email = rand() < 0.6 ? `${ascii[2]}.${ascii[0]}${i}@example.com` : null;
      insertPatient(
        db,
        { fullName, phone, dob, gender: female ? 'female' : 'male', source: pick(['walk-in', 'walk-in', 'phone-in']), email, address: null },
        { createdBy: receptionist?.id ?? null },
      );
      created += 1;
    }

    // ---- appointments ----
    const patients = db.prepare('SELECT id FROM patients').all().map((r) => r.id);
    const doctors = db.prepare('SELECT d.*, sp.name AS specialty FROM doctors d JOIN specialties sp ON sp.id = d.specialty_id').all();
    const servicesBySpecialty = new Map();
    for (const s of db.prepare("SELECT id, specialty_id FROM services WHERE status = 'active'").all()) {
      if (!servicesBySpecialty.has(s.specialty_id)) servicesBySpecialty.set(s.specialty_id, []);
      servicesBySpecialty.get(s.specialty_id).push(s.id);
    }
    const insert = db.prepare(
      `INSERT INTO appointments (patient_id, doctor_id, service_id, appt_date, start_time, end_time, status, symptoms,
         consultation_notes, booked_via, booked_by, scheduled_at, reminder_sent_at, cancel_reason, checked_in_at, completed_at, cancelled_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const patientBusy = new Set();
    let count = 0;
    const firstDay = addDays(today, -77);

    for (const doctor of doctors) {
      const schedule = db.prepare('SELECT * FROM doctor_schedules WHERE doctor_id = ?').all(doctor.id);
      // Some doctors are busier than others, so the ranking has a clear order.
      const popularity = 0.55 + rand() * 0.4;
      for (let offset = 0; offset <= 91; offset++) {
        const date = addDays(firstDay, offset);
        const row = schedule.find((s) => s.weekday === weekdayOf(date));
        if (!row) continue;
        const daysAhead = Math.round((localDateTime(date, '00:00') - localDateTime(today, '00:00')) / 86_400_000);
        const fill = daysAhead < 0 ? 0.55 : daysAhead === 0 ? 0.6 : Math.max(0.08, 0.5 - daysAhead * 0.03);
        for (const slot of slotsForRow(row, doctor.slot_minutes)) {
          const weight = HOUR_WEIGHT[Number(slot.start.slice(0, 2))] ?? 0.6;
          if (rand() > fill * weight * popularity) continue;

          let patientId;
          for (let tries = 0; tries < 6; tries++) {
            const candidate = pick(patients);
            if (!patientBusy.has(`${candidate} ${date}`)) {
              patientId = candidate;
              break;
            }
          }
          if (!patientId) continue;
          patientBusy.add(`${patientId} ${date}`);

          const start = localDateTime(date, slot.start);
          const isPast = start < now;
          const booked = new Date(start.getTime() - (1 + Math.floor(rand() * 9)) * 86_400_000 - Math.floor(rand() * 8) * 3_600_000);
          const bookedAt = booked < now ? booked : new Date(now.getTime() - 3_600_000);
          let status = 'confirmed';
          let checkedIn = null;
          let completed = null;
          let cancelled = null;
          let reason = null;
          if (isPast) {
            const r = rand();
            if (r < 0.13) status = 'cancelled';
            else if (daysAhead === 0 && now - start < 45 * 60_000) status = 'checked_in';
            else status = 'completed';
          } else if (rand() < 0.07) {
            status = 'cancelled';
          }
          if (status === 'cancelled') {
            cancelled = toSqlUtc(new Date(Math.min(start.getTime() - 6 * 3_600_000, now.getTime())));
            reason = pick(['Feeling better', 'Schedule conflict', 'Travelling', null]);
          }
          if (status === 'checked_in' || status === 'completed') checkedIn = toSqlUtc(new Date(start.getTime() - 10 * 60_000));
          if (status === 'completed') completed = toSqlUtc(new Date(start.getTime() + doctor.slot_minutes * 60_000));
          const services = servicesBySpecialty.get(doctor.specialty_id) ?? [];
          insert.run(
            patientId,
            doctor.id,
            services.length && rand() < 0.7 ? pick(services) : null,
            date,
            slot.start,
            slot.end,
            status,
            pick(SYMPTOMS[doctor.specialty] ?? SYMPTOMS['General Medicine']),
            status === 'completed' ? pick(NOTES) : null,
            'reception',
            receptionist?.id ?? null,
            toSqlUtc(bookedAt),
            toSqlUtc(bookedAt), // demo data never triggers reminder emails
            reason,
            checkedIn,
            completed,
            cancelled,
            toSqlUtc(bookedAt),
          );
          count += 1;
        }
      }
    }
    db.prepare("UPDATE appointments SET code = printf('AP%06d', id) WHERE code IS NULL").run();
    return { patients: created, appointments: count };
  });
}

module.exports = { seedDemoHistory };
