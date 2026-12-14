'use strict';

// Demo data for ClinicCare. Runs automatically on the first start (empty database).
// `npm run seed` wipes the database and loads this data again.

const fs = require('node:fs');
const { openDatabase, transaction, DEFAULT_DB_PATH } = require('./db');
const { hashPassword } = require('./auth');
const { insertPatient } = require('./lib/patients');
const { seedSymptomKeywords } = require('./lib/symptoms');
const { normalizeText } = require('./utils/validate');
const { seedDemoHistory } = require('./seed-history');

const DEMO_ACCOUNTS = [
  { role: 'admin', login: 'admin@cliniccare.vn', password: 'Admin@123' },
  { role: 'receptionist', login: 'reception@cliniccare.vn', password: 'Reception@123' },
  { role: 'doctor', login: 'an.nguyen@cliniccare.vn', password: 'Doctor@123' },
  { role: 'patient', login: 'patient@cliniccare.vn', password: 'Patient@123' },
];

const SPECIALTIES = [
  'General Medicine',
  'Pediatrics',
  'Dermatology',
  'Cardiology',
  'Obstetrics & Gynecology',
  'Ear, Nose & Throat',
  'Dentistry',
  'Ophthalmology',
];

const WEEKDAYS_FULL = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday, start: '08:00', end: '17:00', breakStart: '12:00', breakEnd: '13:00',
}));

const DOCTORS = [
  {
    fullName: 'Nguyễn Văn An', email: 'an.nguyen@cliniccare.vn', phone: '0281000001', title: 'MD',
    specialty: 'General Medicine', years: 12, fee: 200000, slot: 30,
    bio: 'Family physician focused on preventive care, chronic disease follow-up and annual health check-ups.',
    schedule: [...WEEKDAYS_FULL, { weekday: 6, start: '08:00', end: '11:30' }],
  },
  {
    fullName: 'Trần Thị Bích', email: 'bich.tran@cliniccare.vn', phone: '0281000002', title: 'MSc, MD',
    specialty: 'Pediatrics', years: 9, fee: 250000, slot: 20,
    bio: 'Pediatrician caring for newborns to teenagers, with a special interest in childhood respiratory illness.',
    schedule: [1, 3, 5].map((weekday) => ({ weekday, start: '07:30', end: '16:30', breakStart: '11:30', breakEnd: '13:00' })),
  },
  {
    fullName: 'Lê Minh Châu', email: 'chau.le@cliniccare.vn', phone: '0281000003', title: 'MD',
    specialty: 'Dermatology', years: 7, fee: 300000, slot: 30,
    bio: 'Dermatologist treating acne, eczema, skin allergies and cosmetic skin concerns.',
    schedule: [2, 4, 6].map((weekday) => ({ weekday, start: '08:00', end: '12:00' })),
  },
  {
    fullName: 'Phạm Quốc Dũng', email: 'dung.pham@cliniccare.vn', phone: '0281000004', title: 'PhD, MD',
    specialty: 'Cardiology', years: 15, fee: 400000, slot: 30,
    bio: 'Cardiologist experienced in hypertension, arrhythmia and heart-failure management.',
    schedule: WEEKDAYS_FULL,
  },
  {
    fullName: 'Hoàng Thu Hà', email: 'ha.hoang@cliniccare.vn', phone: '0281000005', title: 'MD',
    specialty: 'Obstetrics & Gynecology', years: 10, fee: 350000, slot: 45,
    bio: 'Obstetrician-gynecologist providing prenatal care and women’s health consultations.',
    schedule: [1, 2, 4].map((weekday) => ({ weekday, start: '13:00', end: '18:00' })),
  },
];

const SERVICES = [
  ['General Health Check-up', 'General Medicine', 30, 300000, 'Full physical examination with blood pressure, BMI and basic screening.'],
  ['General Consultation', 'General Medicine', 15, 150000, 'Consultation for common illnesses such as fever, cough or stomach ache.'],
  ['Pediatric Consultation', 'Pediatrics', 20, 200000, 'Check-up and consultation for children aged 0–15.'],
  ['Child Vaccination Counseling', 'Pediatrics', 15, 100000, 'Advice on vaccination schedules for infants and children.'],
  ['Acne Treatment Consultation', 'Dermatology', 30, 250000, 'Skin assessment and treatment plan for acne.'],
  ['Skin Allergy Test', 'Dermatology', 45, 450000, 'Patch test to identify the cause of skin allergies.'],
  ['ECG (Electrocardiogram)', 'Cardiology', 20, 180000, 'Records the heart’s electrical activity to detect rhythm problems.'],
  ['Cardiology Consultation', 'Cardiology', 30, 350000, 'Consultation for chest pain, palpitations or high blood pressure.'],
  ['Prenatal Check-up', 'Obstetrics & Gynecology', 30, 300000, 'Routine pregnancy check-up and counseling.'],
  ['Ear, Nose & Throat Endoscopy', 'Ear, Nose & Throat', 20, 280000, 'Endoscopic examination of the ear, nose and throat.'],
  ['Dental Cleaning', 'Dentistry', 45, 300000, 'Professional scaling and polishing.'],
  ['Eye Examination', 'Ophthalmology', 20, 150000, 'Vision test and eye health examination.'],
];

const WALK_IN_PATIENTS = [
  ['Nguyễn Văn Hùng', '0901234567', '1985-03-14', 'male', 'walk-in', '12 Lê Lợi, District 1, Ho Chi Minh City'],
  ['Trần Thị Lan', '0938765432', '1992-07-22', 'female', 'phone-in', null],
  ['Phạm Minh Tuấn', '0977112233', '2001-11-05', 'male', 'walk-in', null],
  ['Võ Thị Ngọc Ánh', '0965554433', '1978-01-30', 'female', 'walk-in', '45 Nguyễn Huệ, District 1, Ho Chi Minh City'],
  ['Đặng Quốc Bảo', '0909887766', '2015-06-18', 'male', 'phone-in', null],
  ['Bùi Thanh Hương', '0388123456', '1995-09-09', 'female', 'walk-in', null],
  ['Nguyễn Thị Hoa', '0356789012', '1960-12-01', 'female', 'phone-in', null],
];

/**
 * Loads the demo clinic. `history: true` also adds ~120 extra patients and three months of
 * appointments (completed, cancelled and upcoming) so the reports and dashboards have data.
 */
function seedDemoData(db, { history = true } = {}) {
  transaction(db, () => {
    const insertUser = db.prepare(
      'INSERT INTO users (full_name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?)',
    );
    const addUser = (fullName, email, phone, password, role) =>
      Number(insertUser.run(fullName, email, phone, hashPassword(password), role).lastInsertRowid);

    const adminId = addUser('Clinic Admin', 'admin@cliniccare.vn', '0281000099', 'Admin@123', 'admin');
    const receptionId = addUser('Front Desk', 'reception@cliniccare.vn', '0281000098', 'Reception@123', 'receptionist');

    const specialtyId = {};
    for (const name of SPECIALTIES) {
      specialtyId[name] = Number(db.prepare('INSERT INTO specialties (name) VALUES (?)').run(name).lastInsertRowid);
    }
    seedSymptomKeywords(db);

    const insertDoctor = db.prepare(
      `INSERT INTO doctors (user_id, full_name, name_search, title, specialty_id, bio, years_experience, consultation_fee, slot_minutes, schedule_updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    );
    const insertSchedule = db.prepare(
      `INSERT INTO doctor_schedules (doctor_id, weekday, start_time, end_time, break_start, break_end)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const d of DOCTORS) {
      const userId = addUser(d.fullName, d.email, d.phone, 'Doctor@123', 'doctor');
      const doctorId = Number(
        insertDoctor.run(userId, d.fullName, normalizeText(d.fullName), d.title, specialtyId[d.specialty], d.bio, d.years, d.fee, d.slot)
          .lastInsertRowid,
      );
      for (const s of d.schedule) {
        insertSchedule.run(doctorId, s.weekday, s.start, s.end, s.breakStart ?? null, s.breakEnd ?? null);
      }
    }

    const insertService = db.prepare(
      `INSERT INTO services (name, name_search, specialty_id, duration_minutes, fee, description, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const [name, specialty, duration, fee, description] of SERVICES) {
      insertService.run(name, normalizeText(name), specialtyId[specialty], duration, fee, description, adminId);
    }

    for (const [fullName, phone, dob, gender, source, address] of WALK_IN_PATIENTS) {
      insertPatient(db, { fullName, phone, dob, gender, source, address, email: null }, { createdBy: receptionId });
    }

    // Demo patient with an online account.
    const patientUserId = addUser('Lê Thị Mai', 'patient@cliniccare.vn', '0912345678', 'Patient@123', 'patient');
    insertPatient(
      db,
      { fullName: 'Lê Thị Mai', phone: '0912345678', dob: '1998-04-12', gender: 'female', source: 'online', email: 'patient@cliniccare.vn', address: null },
      { userId: patientUserId, createdBy: patientUserId },
    );
  });
  if (history) seedDemoHistory(db);
}

// CLI: node src/seed.js --reset      wipe and load the full demo
//      node src/seed.js --history    add demo patients + appointment history to an existing database
if (require.main === module) {
  const dbPath = process.env.DB_PATH || DEFAULT_DB_PATH;
  if (process.argv.includes('--history')) {
    const db = openDatabase(dbPath);
    if (db.prepare('SELECT COUNT(*) AS n FROM appointments').get().n > 0) {
      console.log('This database already has appointments, so no demo history was added.');
    } else if (db.prepare('SELECT COUNT(*) AS n FROM doctors').get().n === 0) {
      console.log('No doctors found. Run `npm run seed` to load the full demo instead.');
    } else {
      const n = seedDemoHistory(db);
      console.log(`Added ${n.patients} demo patients and ${n.appointments} appointments.`);
    }
    db.close();
    process.exit(0);
  }
  if (process.argv.includes('--reset')) {
    try {
      for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbPath + suffix, { force: true });
    } catch (err) {
      console.error('Could not delete the database. Stop the running server (Ctrl + C) and try again.');
      console.error(err.message);
      process.exit(1);
    }
  }
  const db = openDatabase(dbPath);
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) {
    console.log('Database already has data. Use `npm run seed` to reset it.');
  } else {
    seedDemoData(db);
    console.log(`Demo data loaded into ${dbPath}`);
  }
  db.close();
}

module.exports = { seedDemoData, DEMO_ACCOUNTS };
