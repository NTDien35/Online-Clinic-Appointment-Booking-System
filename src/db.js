'use strict';

require('./config'); // sets the clinic time zone before any date is used

const fs = require('node:fs');
const path = require('node:path');

let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch {
  console.error('ClinicCare needs Node.js 22.13 or newer (built-in node:sqlite). Current version: ' + process.version);
  process.exit(1);
}

const SCHEMA_PATH = path.join(__dirname, 'schema.sql');
const DEFAULT_DB_PATH = path.join(__dirname, '..', 'data', 'clinicare.db');

/**
 * Opens (or creates) the SQLite database, applies the schema and upgrades older databases.
 * Pass ':memory:' for tests.
 */
function openDatabase(dbPath = process.env.DB_PATH || DEFAULT_DB_PATH) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  migrate(db);
  return db;
}

/** Adds columns introduced after Sprint 1, then fills derived values. Safe to run every start. */
function migrate(db) {
  const { normalizeText } = require('./utils/validate');
  const hasColumn = (table, column) =>
    db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
  const addColumn = (table, column, definition) => {
    if (!hasColumn(table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  };

  // S2.3 medical notes on patient records
  addColumn('patients', 'allergies', 'TEXT');
  addColumn('patients', 'medical_notes', 'TEXT');
  addColumn('patients', 'updated_at', 'TEXT');
  addColumn('patients', 'updated_by', 'INTEGER REFERENCES users(id)');

  // S1.3 who archived a service and when (the service stays in the admin records)
  addColumn('services', 'archived_at', 'TEXT');
  addColumn('services', 'archived_by', 'INTEGER REFERENCES users(id)');

  // S2.4 who deactivated an account and when
  addColumn('users', 'deactivated_at', 'TEXT');
  addColumn('users', 'deactivated_by', 'INTEGER REFERENCES users(id)');

  // S4.1 accent-free search columns with indexes
  addColumn('doctors', 'name_search', 'TEXT');
  addColumn('services', 'name_search', 'TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_doctors_name_search ON doctors(name_search)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_services_name_search ON services(name_search)');

  for (const table of ['doctors', 'services']) {
    const nameCol = table === 'doctors' ? 'full_name' : 'name';
    const rows = db.prepare(`SELECT id, ${nameCol} AS name FROM ${table} WHERE name_search IS NULL`).all();
    const update = db.prepare(`UPDATE ${table} SET name_search = ? WHERE id = ?`);
    for (const r of rows) update.run(normalizeText(r.name), r.id);
  }

  // S4.1 symptom keywords (idempotent: new keywords reach older databases too)
  require('./lib/symptoms').seedSymptomKeywords(db);
}

/** Runs fn inside a transaction; rolls back if it throws. */
function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { openDatabase, transaction, DEFAULT_DB_PATH };
