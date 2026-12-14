'use strict';

// S5.1 Securely register and log in to a role-specific dashboard

const express = require('express');
const { transaction } = require('../db');
const { badRequest, conflict, unauthorized, forbidden } = require('../utils/errors');
const { normalizePhone, trimOrNull, assertNoErrors } = require('../utils/validate');
const {
  DUMMY_HASH,
  hashPassword,
  verifyPassword,
  passwordProblem,
  createSession,
  destroySession,
  setSessionCookie,
  publicUser,
  SESSION_COOKIE,
} = require('../auth');
const { validatePatientInput, insertPatient, findByPhone } = require('../lib/patients');

module.exports = function authRoutes(db, loginLimiter) {
  const router = express.Router();

  // Online self-registration creates a Patient account.
  // Doctor, receptionist and admin accounts are created by the clinic (see src/seed.js).
  router.post('/register', (req, res) => {
    const body = req.body ?? {};
    const { data, errors } = validatePatientInput({ ...body, source: 'online' }, { allowedSources: ['online'] });
    const pwProblem = passwordProblem(body.password);
    if (pwProblem) errors.password = pwProblem;
    if (body.confirmPassword !== undefined && body.confirmPassword !== body.password) {
      errors.confirmPassword = 'Passwords do not match.';
    }
    assertNoErrors(errors);

    if (db.prepare('SELECT 1 FROM users WHERE phone = ?').get(data.phone)) {
      throw conflict('An account with this phone number already exists.', {
        phone: 'This phone number already has an account. Please log in instead.',
      });
    }
    if (data.email && db.prepare('SELECT 1 FROM users WHERE email = ?').get(data.email)) {
      throw conflict('An account with this email already exists.', {
        email: 'This email already has an account. Please log in instead.',
      });
    }

    // A walk-in patient registered by reception may now create an online account.
    // We only link the existing record when the date of birth also matches.
    const existingPatient = findByPhone(db, data.phone);
    if (existingPatient && (existingPatient.user_id || existingPatient.dob !== data.dob)) {
      throw conflict('This phone number is already registered at the clinic.', {
        phone: 'This phone number is already on file at the clinic. Please contact reception to activate your account.',
      });
    }

    const user = transaction(db, () => {
      const { lastInsertRowid } = db
        .prepare(`INSERT INTO users (full_name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, 'patient')`)
        .run(data.fullName, data.email, data.phone, hashPassword(body.password));
      const userId = Number(lastInsertRowid);
      if (existingPatient) {
        db.prepare('UPDATE patients SET user_id = ?, email = COALESCE(email, ?) WHERE id = ?').run(
          userId,
          data.email,
          existingPatient.id,
        );
      } else {
        insertPatient(db, data, { userId, createdBy: userId });
      }
      return db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    });

    setSessionCookie(res, createSession(db, user.id));
    const pub = publicUser(db, user);
    res.status(201).json({ user: pub, redirect: pub.dashboard });
  });

  router.post('/login', (req, res) => {
    const body = req.body ?? {};
    const rawIdentifier = trimOrNull(body.identifier);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!rawIdentifier || !password) {
      throw badRequest('Please enter your email or phone number and password.', {
        ...(rawIdentifier ? {} : { identifier: 'Email or phone number is required.' }),
        ...(password ? {} : { password: 'Password is required.' }),
      });
    }

    const isEmail = rawIdentifier.includes('@');
    const identifier = isEmail ? rawIdentifier.toLowerCase() : normalizePhone(rawIdentifier);
    loginLimiter.check(req, identifier);

    const user = db.prepare(`SELECT * FROM users WHERE ${isEmail ? 'email' : 'phone'} = ?`).get(identifier);
    const ok = verifyPassword(password, user ? user.password_hash : DUMMY_HASH) && user;
    if (!ok) {
      loginLimiter.fail(req, identifier);
      throw unauthorized('Incorrect email/phone number or password.');
    }
    loginLimiter.reset(req, identifier);
    // S2.4 A deactivated account cannot log in. Only said after a correct password.
    if (user.is_active !== 1) throw forbidden('This account has been deactivated. Please contact the clinic.');

    setSessionCookie(res, createSession(db, user.id));
    const pub = publicUser(db, user);
    res.json({ user: pub, redirect: pub.dashboard });
  });

  router.post('/logout', (req, res) => {
    destroySession(db, req.sessionToken);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.status(204).end();
  });

  // Returns { user: null } when logged out, so pages can check the session without an error.
  router.get('/me', (req, res) => {
    res.json({ user: req.user });
  });

  return router;
};
