/* Admin dashboard (S5.1 role-specific landing page) */
'use strict';

(async () => {
  const user = await CC.shell('/admin/');
  document.getElementById('greeting').textContent = `Hello, ${user.fullName}`;

  const s = await CC.api('/stats');
  const items = [
    [s.appointmentsToday, 'Appointments today', `${s.checkedInNow} checked in right now`],
    [s.upcomingWeek, 'Booked for the next 7 days', 'Confirmed appointments'],
    [s.patients, 'Patient records', `${s.patientsToday} registered today`],
    [s.activeServices, 'Active services', s.doctorsWithoutSchedule ? `${s.doctorsWithoutSchedule} doctor(s) without working hours` : `${s.doctors} doctors, all scheduled`],
    [s.emailsFailed, 'Failed emails', s.emailsFailed ? 'See the email log' : 'All delivered'],
  ];
  document.getElementById('stats').innerHTML = items
    .map(
      ([value, label, sub]) =>
        `<div class="stat"><div class="value">${value}</div><div class="label">${CC.esc(label)}</div><div class="small muted">${CC.esc(sub)}</div></div>`,
    )
    .join('');
})();
