'use strict';

// S5.3 Email delivery log for the admin: what was sent, what failed, retry, preview.

const express = require('express');
const { requireRole } = require('../auth');
const { notFound, conflict } = require('../utils/errors');
const { clock } = require('../utils/clock');

module.exports = function emailsRoutes(db, notifier) {
  const router = express.Router();
  router.use(requireRole('admin'));

  router.get('/', (req, res) => {
    const status = ['queued', 'sent', 'failed'].includes(req.query.status) ? req.query.status : null;
    const rows = db
      .prepare(
        `SELECT e.id, e.kind, e.to_email, e.subject, e.status, e.attempts, e.last_error, e.transport, e.sent_at, e.created_at,
                a.code AS appointment_code
         FROM email_log e LEFT JOIN appointments a ON a.id = e.appointment_id
         ${status ? 'WHERE e.status = ?' : ''} ORDER BY e.id DESC LIMIT 200`,
      )
      .all(...(status ? [status] : []));
    const counts = db
      .prepare('SELECT status, COUNT(*) AS n FROM email_log GROUP BY status')
      .all()
      .reduce((acc, r) => ({ ...acc, [r.status]: r.n }), { queued: 0, sent: 0, failed: 0 });
    res.json({
      transport: notifier.transportName,
      counts,
      emails: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        to: r.to_email,
        subject: r.subject,
        status: r.status,
        attempts: r.attempts,
        lastError: r.last_error,
        transport: r.transport,
        sentAt: r.sent_at,
        createdAt: r.created_at,
        appointmentCode: r.appointment_code,
      })),
    });
  });

  // The email exactly as the patient receives it. Email HTML uses inline styles, so this
  // response gets its own locked-down CSP and runs sandboxed.
  router.get('/:id/preview', (req, res) => {
    const row = db.prepare('SELECT html FROM email_log WHERE id = ?').get(Number(req.params.id));
    if (!row) throw notFound('Email not found.');
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
    res.type('html').send(row.html);
  });

  // Put a failed email back in the queue.
  router.post('/:id/retry', (req, res) => {
    const row = db.prepare('SELECT * FROM email_log WHERE id = ?').get(Number(req.params.id));
    if (!row) throw notFound('Email not found.');
    if (row.status !== 'failed') throw conflict('Only failed emails can be retried.');
    db.prepare("UPDATE email_log SET status = 'queued', attempts = 0, next_attempt_at = ? WHERE id = ?").run(
      clock.now().getTime(),
      row.id,
    );
    notifier.processQueue().catch(() => {});
    res.json({ ok: true });
  });

  return router;
};
