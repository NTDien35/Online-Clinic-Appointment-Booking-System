'use strict';

const config = require('./config');
const { openDatabase } = require('./db');
const { createApp } = require('./app');
const { createNotifier } = require('./lib/mailer');
const { seedDemoData, DEMO_ACCOUNTS } = require('./seed');

const PORT = config.port;

const db = openDatabase();
const userCount = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
if (userCount === 0) {
  seedDemoData(db);
  console.log('Empty database: demo data loaded.');
} else if (db.prepare('SELECT COUNT(*) AS n FROM appointments').get().n === 0) {
  console.log('Tip: no appointments yet. Run `npm run seed:history` to add 3 months of demo appointments (keeps your data).');
}

// S5.3 Email queue + 24-hour reminder job run in the background while the server is up.
const notifier = createNotifier(db);
notifier.start();

createApp({ db, notifier }).listen(PORT, () => {
  console.log(`\nClinicCare is running at http://localhost:${PORT}\n`);
  console.log(
    config.email.smtp
      ? `Emails: sent through SMTP server ${config.email.smtp.host}`
      : `Emails: no SMTP server set, so emails are saved to ${config.email.outboxDir} (see .env.example)`,
  );
  console.log('Demo accounts:');
  for (const a of DEMO_ACCOUNTS) {
    console.log(`  ${a.role.padEnd(13)} ${a.login.padEnd(28)} ${a.password}`);
  }
  console.log('');
});
