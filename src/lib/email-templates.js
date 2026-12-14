'use strict';

// S5.3 Email templates: booking confirmation, rescheduled, cancelled and 24-hour reminder.
// Every email states the appointment date, time, doctor name and clinic address (AC).

const config = require('../config');

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function longDate(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

const COPY = {
  confirmation: {
    subject: (a) => `Booking confirmed: ${longDate(a.date)} at ${a.start} with Dr. ${a.doctor.fullName}`,
    heading: 'Your appointment is confirmed',
    intro: 'Thank you for booking with us. Here are the details of your visit.',
  },
  rescheduled: {
    subject: (a) => `Appointment moved: now ${longDate(a.date)} at ${a.start}`,
    heading: 'Your appointment has a new time',
    intro: 'Your appointment was rescheduled. Please note the new date and time below.',
  },
  cancelled: {
    subject: (a) => `Appointment cancelled: ${longDate(a.date)} at ${a.start}`,
    heading: 'Your appointment was cancelled',
    intro: 'This appointment has been cancelled and the time slot released. You can book a new time on our website.',
  },
  reminder: {
    subject: (a) => `Reminder: your appointment is tomorrow at ${a.start}`,
    heading: 'See you soon',
    intro: 'This is a reminder that your appointment is coming up within the next 24 hours.',
  },
};

/** Builds { subject, html, text } for an appointment (as returned by appointments.format). */
function render(kind, appt) {
  const copy = COPY[kind];
  const subject = kind === 'reminder' && appt.reminderLabel
    ? `Reminder: your appointment is ${appt.reminderLabel} at ${appt.start}`
    : copy.subject(appt);
  const rows = [
    ['Appointment', appt.code],
    ['Date', longDate(appt.date)],
    ['Time', `${appt.start} – ${appt.end}`],
    ['Doctor', `Dr. ${appt.doctor.fullName}${appt.doctor.title ? `, ${appt.doctor.title}` : ''}`],
    ['Specialty', appt.doctor.specialtyName],
    ...(appt.service ? [['Service', appt.service.name]] : []),
    ['Clinic', config.clinic.name],
    ['Address', config.clinic.address],
  ];
  const manageUrl = `${config.appUrl}/patient/`;
  const footer =
    kind === 'cancelled'
      ? `Book a new time: ${config.appUrl}/find.html`
      : `Need to change it? You can reschedule or cancel online up to ${config.booking.changeCutoffHours} hours before the visit: ${manageUrl}`;

  const text = [
    `Hello ${appt.patient.fullName},`,
    '',
    copy.intro,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    '',
    kind === 'cancelled' ? '' : 'Please arrive 10 minutes early and bring your ID card.',
    footer,
    `Questions? Call ${config.clinic.phone}.`,
    '',
    config.clinic.name,
  ].join('\n');

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f3f6f5;font-family:'Segoe UI',Arial,sans-serif;color:#17262f;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #d3ddd9;border-radius:10px;">
    <tr><td style="padding:20px 28px;border-bottom:4px solid #0b6b5d;">
      <strong style="font-size:18px;color:#0b6b5d;">ClinicCare</strong>
    </td></tr>
    <tr><td style="padding:28px;">
      <h1 style="margin:0 0 8px;font-size:22px;">${esc(copy.heading)}</h1>
      <p style="margin:0 0 20px;color:#56666d;">Hello ${esc(appt.patient.fullName)}, ${esc(copy.intro.charAt(0).toLowerCase() + copy.intro.slice(1))}</p>
      <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:15px;">
        ${rows
          .map(
            ([k, v]) => `<tr><td style="padding:8px 0;color:#56666d;width:120px;vertical-align:top;border-bottom:1px solid #eef2f0;">${esc(k)}</td>
            <td style="padding:8px 0;font-weight:600;border-bottom:1px solid #eef2f0;">${esc(v)}</td></tr>`,
          )
          .join('')}
      </table>
      ${kind === 'cancelled' ? '' : '<p style="margin:20px 0 0;">Please arrive 10 minutes early and bring your ID card.</p>'}
      <p style="margin:12px 0 0;color:#56666d;font-size:14px;">${esc(footer)}</p>
    </td></tr>
    <tr><td style="padding:16px 28px;background:#f8faf9;border-top:1px solid #d3ddd9;font-size:13px;color:#56666d;border-radius:0 0 10px 10px;">
      ${esc(config.clinic.name)} · ${esc(config.clinic.address)} · ${esc(config.clinic.phone)}
    </td></tr>
  </table>
</body></html>`;

  return { subject, html, text };
}

module.exports = { render, longDate };
