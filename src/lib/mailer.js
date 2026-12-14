'use strict';

// S5.3 Email notifications
//  - Transports: real SMTP (nodemailer, e.g. SendGrid/Gmail SMTP) or a local "outbox" folder
//    when no SMTP server is configured, so the feature can be demonstrated offline.
//  - Every email goes through the email_log table: queued → sent, with retries and backoff.
//  - A reminder job queues an email 24 hours before each confirmed appointment.

const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');
const { clock, toSqlUtc, fromSqlUtc } = require('../utils/clock');
const { render } = require('./email-templates');
const appointments = require('./appointments');

// Wait 1 minute after the first failure, then 5 minutes, then give up (status "failed").
const BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000];

function smtpTransport(smtp) {
  const nodemailer = require('nodemailer');
  const transporter = nodemailer.createTransport({ ...smtp, connectionTimeout: 10_000 });
  return {
    name: 'smtp',
    send: (mail) => transporter.sendMail({ from: config.email.from, ...mail }),
  };
}

/** Writes each email to data/outbox/ as an .html file instead of sending it. */
function outboxTransport(dir) {
  return {
    name: 'outbox',
    async send(mail) {
      await fs.promises.mkdir(dir, { recursive: true });
      const file = path.join(dir, `${String(mail.id).padStart(5, '0')}-${mail.kind}.html`);
      await fs.promises.writeFile(file, mail.html, 'utf8');
    },
  };
}

/** For tests: keeps sent mail in memory; `failTimes` makes the next N sends throw. */
function memoryTransport() {
  const t = {
    name: 'memory',
    sent: [],
    failTimes: 0,
    async send(mail) {
      if (t.failTimes > 0) {
        t.failTimes -= 1;
        throw new Error('SMTP connection timed out');
      }
      t.sent.push(mail);
    },
  };
  return t;
}

function defaultTransport() {
  return config.email.smtp ? smtpTransport(config.email.smtp) : outboxTransport(config.email.outboxDir);
}

function createNotifier(db, { transport = defaultTransport(), autoFlush = true } = {}) {
  let running = null;
  const timers = [];

  /** Queues one email for an appointment. Patients without an email address are skipped. */
  function enqueue(appointmentId, kind, extra = {}) {
    const row = appointments.getRow(db, appointmentId);
    if (!row || !row.patient_email) return null;
    const appt = { ...appointments.format(row), ...extra };
    const mail = render(kind, appt);
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO email_log (appointment_id, kind, to_email, subject, html, text_body, next_attempt_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(appointmentId, kind, row.patient_email, mail.subject, mail.html, mail.text, clock.now().getTime());
    if (autoFlush) setImmediate(() => processQueue().catch((e) => console.error('Email queue error:', e)));
    return Number(lastInsertRowid);
  }

  /** Sends every queued email whose next attempt is due. Safe to call often. */
  function processQueue() {
    if (running) return running;
    running = (async () => {
      const due = db
        .prepare("SELECT * FROM email_log WHERE status = 'queued' AND next_attempt_at <= ? ORDER BY id LIMIT 25")
        .all(clock.now().getTime());
      let sent = 0;
      for (const m of due) {
        const attempts = m.attempts + 1;
        try {
          await transport.send({ id: m.id, kind: m.kind, to: m.to_email, subject: m.subject, html: m.html, text: m.text_body });
          db.prepare(
            "UPDATE email_log SET status = 'sent', attempts = ?, sent_at = ?, transport = ?, last_error = NULL WHERE id = ?",
          ).run(attempts, toSqlUtc(clock.now()), transport.name, m.id);
          sent += 1;
        } catch (err) {
          const giveUp = attempts >= config.email.maxAttempts;
          db.prepare(
            'UPDATE email_log SET status = ?, attempts = ?, last_error = ?, next_attempt_at = ?, transport = ? WHERE id = ?',
          ).run(
            giveUp ? 'failed' : 'queued',
            attempts,
            String(err.message || err).slice(0, 500),
            clock.now().getTime() + BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)],
            transport.name,
            m.id,
          );
        }
      }
      return sent;
    })().finally(() => {
      running = null;
    });
    return running;
  }

  /**
   * Queues reminders for confirmed appointments starting within the next 24 hours.
   * Skips visits that were booked (or moved) less than 24 hours ahead — their confirmation
   * email already went out moments before. Each appointment gets at most one reminder.
   */
  function queueDueReminders() {
    const now = clock.now();
    const windowMs = config.email.reminderHoursBefore * 3_600_000;
    const today = toLocalYmd(now);
    const until = toLocalYmd(new Date(now.getTime() + windowMs));
    const candidates = db
      .prepare(
        `SELECT * FROM appointments WHERE status = 'confirmed' AND reminder_sent_at IS NULL
         AND appt_date BETWEEN ? AND ?`,
      )
      .all(today, until);
    let queued = 0;
    for (const a of candidates) {
      const start = appointments.startOf(a);
      const remindAt = new Date(start.getTime() - windowMs);
      if (start <= now || now < remindAt) continue;
      db.prepare('UPDATE appointments SET reminder_sent_at = ? WHERE id = ?').run(toSqlUtc(now), a.id);
      if (fromSqlUtc(a.scheduled_at) >= remindAt) continue; // booked/moved within 24h: no reminder needed
      const label = toLocalYmd(start) === today ? 'today' : 'tomorrow';
      if (enqueue(a.id, 'reminder', { reminderLabel: label })) queued += 1;
    }
    return queued;
  }

  function start() {
    timers.push(setInterval(() => processQueue().catch(() => {}), config.email.queueIntervalMs));
    timers.push(
      setInterval(() => {
        try {
          queueDueReminders();
        } catch (e) {
          console.error('Reminder job error:', e);
        }
      }, config.email.reminderIntervalMs),
    );
    timers.forEach((t) => t.unref());
    queueDueReminders();
    processQueue().catch(() => {});
  }

  function stop() {
    timers.splice(0).forEach(clearInterval);
  }

  return { enqueue, processQueue, queueDueReminders, start, stop, transportName: transport.name, transport };
}

function toLocalYmd(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

module.exports = { createNotifier, memoryTransport, outboxTransport, smtpTransport, BACKOFF_MS };
