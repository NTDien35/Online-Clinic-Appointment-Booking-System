'use strict';

const crypto = require('node:crypto');
const { unauthorized, forbidden, HttpError } = require('./utils/errors');

const SESSION_COOKIE = 'cc_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

const DASHBOARDS = {
  admin: '/admin/',
  receptionist: '/reception/',
  doctor: '/doctor/',
  patient: '/patient/',
};

// ---------- Passwords (scrypt, no native dependencies) ----------

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  const [alg, saltB64, hashB64] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(String(password), Buffer.from(saltB64, 'base64'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

// Used when the account does not exist, so a failed login takes the same time either way.
const DUMMY_HASH = hashPassword('dummy-password-for-timing');

/** At least 8 characters with at least one letter and one digit. */
function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 128) return 'Password is too long.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Password must contain letters and numbers.';
  return null;
}

// ---------- Sessions ----------

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    sha256(token),
    userId,
    Date.now() + SESSION_TTL_MS,
  );
  return token;
}

function destroySession(db, token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1 && part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

/** Shape of the user object sent to the browser. */
function publicUser(db, row) {
  const user = {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    dashboard: DASHBOARDS[row.role],
  };
  if (row.role === 'doctor') {
    const doc = db.prepare('SELECT id FROM doctors WHERE user_id = ?').get(row.id);
    user.doctorId = doc ? doc.id : null;
  }
  if (row.role === 'patient') {
    const pat = db.prepare('SELECT id FROM patients WHERE user_id = ?').get(row.id);
    user.patientId = pat ? pat.id : null;
  }
  return user;
}

// ---------- Middleware ----------

/** Attaches req.user (or null) from the session cookie. */
function loadUser(db) {
  return (req, _res, next) => {
    req.user = null;
    req.sessionToken = readCookie(req, SESSION_COOKIE);
    if (req.sessionToken) {
      const row = db
        .prepare(
          `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_active = 1`,
        )
        .get(sha256(req.sessionToken), Date.now());
      if (row) req.user = publicUser(db, row);
    }
    next();
  };
}

/** API guard: 401 if not logged in, 403 if the role is not allowed. */
function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (roles.length && !roles.includes(req.user.role)) return next(forbidden());
    next();
  };
}

/** Page guard: redirects to the login page (or the user's own dashboard) instead of returning JSON. */
function pageGuard(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.redirect(`/login.html?next=${encodeURIComponent(req.originalUrl)}`);
    }
    if (!roles.includes(req.user.role)) return res.redirect(req.user.dashboard);
    next();
  };
}

// ---------- Brute-force protection for login ----------

function createLoginLimiter({ maxFailures = 5, windowMs = 15 * 60 * 1000 } = {}) {
  const failures = new Map();
  const keyOf = (req, identifier) => `${req.ip}|${String(identifier).toLowerCase()}`;
  return {
    check(req, identifier) {
      const entry = failures.get(keyOf(req, identifier));
      if (entry && Date.now() - entry.first < windowMs && entry.count >= maxFailures) {
        const minutes = Math.ceil((windowMs - (Date.now() - entry.first)) / 60000);
        throw new HttpError(429, `Too many failed attempts. Please try again in ${minutes} minute(s).`);
      }
    },
    fail(req, identifier) {
      const key = keyOf(req, identifier);
      const entry = failures.get(key);
      if (!entry || Date.now() - entry.first >= windowMs) failures.set(key, { count: 1, first: Date.now() });
      else entry.count += 1;
    },
    reset(req, identifier) {
      failures.delete(keyOf(req, identifier));
    },
  };
}

module.exports = {
  SESSION_COOKIE,
  DASHBOARDS,
  DUMMY_HASH,
  hashPassword,
  verifyPassword,
  passwordProblem,
  createSession,
  destroySession,
  setSessionCookie,
  publicUser,
  loadUser,
  requireRole,
  pageGuard,
  createLoginLimiter,
};
