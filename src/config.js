'use strict';

// Central settings. Values can be overridden in a `.env` file (see .env.example).

const path = require('node:path');

try {
  process.loadEnvFile(path.join(__dirname, '..', '.env'));
} catch {
  /* no .env file — use defaults */
}

// All clinic dates and times use one time zone, whatever the host machine is set to.
process.env.TZ = process.env.CLINIC_TZ || 'Asia/Ho_Chi_Minh';

const num = (value, fallback) => (value !== undefined && value !== '' && !Number.isNaN(Number(value)) ? Number(value) : fallback);

const config = {
  port: num(process.env.PORT, 3000),
  appUrl: process.env.APP_URL || `http://localhost:${num(process.env.PORT, 3000)}`,
  clinic: {
    name: process.env.CLINIC_NAME || 'ClinicCare Outpatient Clinic',
    address: process.env.CLINIC_ADDRESS || '123 Nguyễn Văn Cừ, Ward 4, District 5, Ho Chi Minh City',
    phone: process.env.CLINIC_PHONE || '028 1000 0098',
  },
  booking: {
    windowDays: num(process.env.BOOKING_WINDOW_DAYS, 30), // how far ahead patients can book
    changeCutoffHours: num(process.env.CHANGE_CUTOFF_HOURS, 4), // S3.3 reschedule/cancel cut-off
  },
  email: {
    from: process.env.MAIL_FROM || 'ClinicCare <no-reply@cliniccare.vn>',
    reminderHoursBefore: num(process.env.REMINDER_HOURS_BEFORE, 24),
    maxAttempts: num(process.env.EMAIL_MAX_ATTEMPTS, 3),
    queueIntervalMs: num(process.env.EMAIL_QUEUE_INTERVAL_MS, 30_000),
    reminderIntervalMs: num(process.env.REMINDER_INTERVAL_MS, 5 * 60_000),
    outboxDir: process.env.EMAIL_OUTBOX_DIR || path.join(__dirname, '..', 'data', 'outbox'),
    smtp: process.env.SMTP_HOST
      ? {
          host: process.env.SMTP_HOST,
          port: num(process.env.SMTP_PORT, 587),
          secure: process.env.SMTP_SECURE === 'true',
          auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
        }
      : null,
  },
};

module.exports = config;
