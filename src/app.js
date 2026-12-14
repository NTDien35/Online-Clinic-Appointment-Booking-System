'use strict';

require('./config');
const path = require('node:path');
const express = require('express');
const { HttpError } = require('./utils/errors');
const { loadUser, pageGuard, createLoginLimiter } = require('./auth');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function securityHeaders(_req, res, next) {
  res.set({
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
  });
  next();
}

/** API writes must be JSON — together with SameSite cookies this blocks cross-site form posts. */
function requireJson(req, _res, next) {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !req.is('application/json')) {
    return next(new HttpError(415, 'Requests must be sent as JSON.'));
  }
  next();
}

function createApp({ db, loginLimiter = createLoginLimiter(), notifier = require('./lib/mailer').createNotifier(db) }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(express.json({ limit: '100kb' }));
  app.use(loadUser(db));

  // ---- REST API ----
  const api = express.Router();
  api.use(requireJson);
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use('/auth', require('./routes/auth.routes')(db, loginLimiter));
  api.use('/specialties', require('./routes/specialties.routes')(db));
  api.use('/services', require('./routes/services.routes')(db));
  api.use('/doctors', require('./routes/doctors.routes')(db));
  api.use('/patients', require('./routes/patients.routes')(db));
  api.use('/appointments', require('./routes/appointments.routes')(db, notifier));
  api.use('/search', require('./routes/search.routes')(db));
  api.use('/admin', require('./routes/admin.routes')(db));
  api.use('/users', require('./routes/users.routes')(db));
  api.use('/reports', require('./routes/reports.routes')(db));
  api.use('/emails', require('./routes/emails.routes')(db, notifier));
  api.use('/stats', require('./routes/stats.routes')(db));
  api.use((_req, _res, next) => next(new HttpError(404, 'API endpoint not found.')));
  app.use('/api', api);

  // ---- Role-specific pages (server-side guard before static files) ----
  app.use('/admin', pageGuard('admin'));
  app.use('/reception', pageGuard('receptionist', 'admin'));
  app.use('/doctor', pageGuard('doctor'));
  app.use('/patient', pageGuard('patient'));
  app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));
  app.use((_req, res) => res.status(404).sendFile(path.join(PUBLIC_DIR, '404.html')));

  // ---- Errors ----
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON body.' });
    }
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message, ...(err.fields ? { fields: err.fields } : {}) });
    }
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });

  app.locals.notifier = notifier;
  return app;
}

module.exports = { createApp };
