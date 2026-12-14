/* S3.4 Doctor's daily appointments with patient symptoms (+ S3.2 live status, complete visit) */
'use strict';

(async () => {
  const { api, esc, fmtVND, todayYmd, fmtLongDate, statusBadge, confirmDialog, notice, GENDER } = CC;
  const user = await CC.shell('/doctor/');
  if (!user.doctorId) {
    document.getElementById('subtitle').textContent = 'Your account is not linked to a doctor profile yet. Please contact the clinic admin.';
    return;
  }

  const dateInput = document.getElementById('date');
  const dayEl = document.getElementById('day');
  const noticeEl = document.getElementById('notice');
  dateInput.value = todayYmd();
  let list = [];

  const { doctor } = await api(`/doctors/${user.doctorId}`);
  document.getElementById('greeting').textContent = `Good day, Dr. ${doctor.fullName}`;
  document.getElementById('d-specialty').textContent = doctor.specialtyName;
  document.getElementById('d-years').textContent = `${doctor.yearsExperience ?? 0} years`;
  document.getElementById('d-fee').textContent = fmtVND(doctor.consultationFee);
  document.getElementById('d-slot').textContent = `${doctor.slotMinutes} minutes`;
  document.getElementById('hours').innerHTML = doctor.schedule.length
    ? doctor.schedule
        .map(
          (d) => `<tr><td>${esc(d.weekdayName)}</td><td>${esc(d.start)}–${esc(d.end)}${
            d.breakStart ? ` <span class="muted small">(break ${esc(d.breakStart)}–${esc(d.breakEnd)})</span>` : ''
          }</td></tr>`,
        )
        .join('')
    : '<tr><td class="muted">No working hours set yet.</td></tr>';

  async function load() {
    const date = dateInput.value || todayYmd();
    const data = await api(`/appointments/doctor?date=${date}`);
    list = data.appointments;
    const isToday = date === todayYmd();
    document.getElementById('day-title').textContent = isToday ? `Today, ${fmtLongDate(date)}` : fmtLongDate(date);
    const waiting = list.filter((a) => a.status === 'checked_in').length;
    const done = list.filter((a) => a.status === 'completed').length;
    document.getElementById('subtitle').textContent =
      `${list.length} appointment${list.length === 1 ? '' : 's'}${isToday ? `: ${waiting} checked in and waiting, ${done} completed` : ''}` +
      (data.cancelledCount ? `. ${data.cancelledCount} cancelled.` : '.');

    dayEl.innerHTML = list.length
      ? list
          .map(
            (a) => `<article class="appt">
              <div class="when"><strong>${esc(a.start)}–${esc(a.end)}</strong><span>${esc(a.code)}</span></div>
              <div>
                <h3>${esc(a.patient.fullName)} ${statusBadge(a.status)}</h3>
                <p class="meta">${esc(a.patient.code)}, ${GENDER[a.patient.gender] || ''}, age ${a.patient.age}${a.service ? `. ${esc(a.service.name)}` : ''}</p>
                ${a.patient.allergies ? `<span class="allergy">Allergy: ${esc(a.patient.allergies)}</span>` : ''}
                <p class="symptoms"><b>Symptoms:</b> ${esc(a.symptoms || 'Not given')}</p>
                ${a.consultationNotes ? `<p class="small muted"><b>Notes:</b> ${esc(a.consultationNotes)}</p>` : ''}
              </div>
              <div class="actions">${
                a.status === 'checked_in' ? `<button class="btn small" data-complete="${a.id}">Complete visit</button>` : ''
              }</div>
            </article>`,
          )
          .join('')
      : `<div class="panel empty">No appointments ${isToday ? 'today' : 'on this day'}.</div>`;
    document.getElementById('updated').textContent = `Live, updated ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  }

  dayEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-complete]');
    if (!btn) return;
    const a = list.find((x) => x.id === Number(btn.dataset.complete));
    const notes = await confirmDialog({
      title: `Complete visit with ${a.patient.fullName}?`,
      body: `${a.start}–${a.end}. Symptoms: ${a.symptoms || 'not given'}.`,
      field: { label: 'Consultation notes (optional)', placeholder: 'Diagnosis, prescription, follow-up', maxLength: 2000 },
      confirmLabel: 'Mark as Completed',
    });
    if (notes === null) return;
    try {
      await api(`/appointments/${a.id}/complete`, { method: 'POST', body: { notes } });
      notice(noticeEl, 'success', `Visit with ${a.patient.fullName} marked as Completed.`);
    } catch (err) {
      notice(noticeEl, 'error', err.message);
    }
    load();
  });

  dateInput.addEventListener('change', load);
  // S3.2: front-desk check-ins appear here without reloading the page.
  setInterval(() => {
    if (!document.hidden && !document.querySelector('dialog[open]')) load();
  }, 15000);
  load();
})();
