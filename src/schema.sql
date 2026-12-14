-- ClinicCare database schema (SQLite)
-- Covers Sprint 1 stories: S5.1 auth, S1.1 services, S1.2 doctor schedules, S2.1/S2.2 patients.

PRAGMA foreign_keys = ON;

-- S5.1 Users of every role. Patients who register online also get a row in `patients`.
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name     TEXT    NOT NULL,
  email         TEXT    UNIQUE,              -- stored lower-case, optional for patients
  phone         TEXT    UNIQUE,              -- stored as 10 digits, e.g. 0901234567
  password_hash TEXT    NOT NULL,            -- scrypt$salt$hash
  role          TEXT    NOT NULL CHECK (role IN ('admin', 'receptionist', 'doctor', 'patient')),
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

-- Login sessions. Only a SHA-256 hash of the cookie token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,               -- epoch milliseconds
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS specialties (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT    NOT NULL UNIQUE COLLATE NOCASE
);

-- S1.1 Medical service catalog
CREATE TABLE IF NOT EXISTS services (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  name             TEXT    NOT NULL,
  specialty_id     INTEGER NOT NULL REFERENCES specialties(id),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 5 AND 480),
  fee              INTEGER NOT NULL CHECK (fee >= 0),          -- VND
  description      TEXT,
  status           TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by       INTEGER REFERENCES users(id),
  created_at       TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (name COLLATE NOCASE, specialty_id)
);
CREATE INDEX IF NOT EXISTS idx_services_specialty ON services(specialty_id);

-- Doctor profiles (linked to a doctor login account)
CREATE TABLE IF NOT EXISTS doctors (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id             INTEGER UNIQUE REFERENCES users(id),
  full_name           TEXT    NOT NULL,
  title               TEXT,                                    -- e.g. "MD", "MSc, MD"
  specialty_id        INTEGER NOT NULL REFERENCES specialties(id),
  bio                 TEXT,
  years_experience    INTEGER,
  consultation_fee    INTEGER NOT NULL DEFAULT 0,              -- VND
  slot_minutes        INTEGER NOT NULL DEFAULT 30 CHECK (slot_minutes IN (10, 15, 20, 30, 45, 60)),
  schedule_updated_at TEXT
);

-- S1.2 Weekly working schedule: one working window per weekday, with an optional break.
CREATE TABLE IF NOT EXISTS doctor_schedules (
  doctor_id   INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  weekday     INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),  -- 0 = Sunday ... 6 = Saturday
  start_time  TEXT    NOT NULL,                                  -- 'HH:MM'
  end_time    TEXT    NOT NULL,
  break_start TEXT,
  break_end   TEXT,
  PRIMARY KEY (doctor_id, weekday)
);

-- S2.1 / S2.2 Patient records (walk-in, phone-in or online)
CREATE TABLE IF NOT EXISTS patients (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_code TEXT    UNIQUE,                 -- e.g. PT000012, set right after insert
  full_name    TEXT    NOT NULL,
  name_search  TEXT    NOT NULL,               -- lower-case, accents removed, for search
  phone        TEXT    NOT NULL UNIQUE,
  dob          TEXT    NOT NULL,               -- 'YYYY-MM-DD'
  gender       TEXT    NOT NULL CHECK (gender IN ('male', 'female', 'other')),
  email        TEXT,
  address      TEXT,
  source       TEXT    NOT NULL CHECK (source IN ('walk-in', 'phone-in', 'online')),
  user_id      INTEGER UNIQUE REFERENCES users(id),
  created_by   INTEGER REFERENCES users(id),
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_patients_name_search ON patients(name_search);

-- ---------------------------------------------------------------------------
-- Sprint 2 & 3 additions. New columns on older tables are added in db.js (migrate),
-- so databases created by the Sprint 1 version are upgraded without losing data.
-- ---------------------------------------------------------------------------

-- S3.1–S3.4 Appointments. Dates/times are clinic local time (Asia/Ho_Chi_Minh, UTC+7).
CREATE TABLE IF NOT EXISTS appointments (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  code               TEXT    UNIQUE,                       -- e.g. AP000123, set right after insert
  patient_id         INTEGER NOT NULL REFERENCES patients(id),
  doctor_id          INTEGER NOT NULL REFERENCES doctors(id),
  service_id         INTEGER REFERENCES services(id),
  appt_date          TEXT    NOT NULL,                     -- 'YYYY-MM-DD'
  start_time         TEXT    NOT NULL,                     -- 'HH:MM'
  end_time           TEXT    NOT NULL,
  status             TEXT    NOT NULL DEFAULT 'confirmed'
                     CHECK (status IN ('confirmed', 'checked_in', 'completed', 'cancelled')),
  symptoms           TEXT,
  consultation_notes TEXT,
  booked_via         TEXT    NOT NULL CHECK (booked_via IN ('online', 'reception')),
  booked_by          INTEGER REFERENCES users(id),
  reschedule_count   INTEGER NOT NULL DEFAULT 0,
  scheduled_at       TEXT    NOT NULL DEFAULT (datetime('now')),  -- last time the date/time was set (UTC)
  reminder_sent_at   TEXT,
  cancel_reason      TEXT,
  cancelled_by       INTEGER REFERENCES users(id),
  checked_in_at      TEXT,
  completed_at       TEXT,
  cancelled_at       TEXT,
  created_at         TEXT    NOT NULL DEFAULT (datetime('now'))
);
-- The slot lock: one active (not cancelled) appointment per doctor per slot.
CREATE UNIQUE INDEX IF NOT EXISTS ux_appointments_doctor_slot
  ON appointments(doctor_id, appt_date, start_time) WHERE status <> 'cancelled';
CREATE INDEX IF NOT EXISTS idx_appointments_date ON appointments(appt_date, start_time);
CREATE INDEX IF NOT EXISTS idx_appointments_patient ON appointments(patient_id, appt_date);

-- Audit trail of what happened to each appointment.
CREATE TABLE IF NOT EXISTS appointment_events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  event          TEXT    NOT NULL,     -- booked, rescheduled, cancelled, checked_in, completed
  detail         TEXT,
  user_id        INTEGER REFERENCES users(id),
  created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_appointment_events ON appointment_events(appointment_id);

-- S4.1 Symptom → specialty lookup (keywords stored without accents, e.g. "dau nguc").
CREATE TABLE IF NOT EXISTS symptom_keywords (
  keyword      TEXT    NOT NULL,
  specialty_id INTEGER NOT NULL REFERENCES specialties(id) ON DELETE CASCADE,
  PRIMARY KEY (keyword, specialty_id)
);

-- S5.3 Outgoing email queue and delivery log.
CREATE TABLE IF NOT EXISTS email_log (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  appointment_id  INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
  kind            TEXT    NOT NULL CHECK (kind IN ('confirmation', 'rescheduled', 'cancelled', 'reminder')),
  to_email        TEXT    NOT NULL,
  subject         TEXT    NOT NULL,
  html            TEXT    NOT NULL,
  text_body       TEXT    NOT NULL,
  status          TEXT    NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT,
  next_attempt_at INTEGER NOT NULL,          -- epoch milliseconds
  transport       TEXT,
  sent_at         TEXT,
  created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_email_queue ON email_log(status, next_attempt_at);
