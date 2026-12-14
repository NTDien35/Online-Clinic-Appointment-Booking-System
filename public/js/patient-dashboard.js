/* S5.2 Upcoming appointments and visit history · S3.3 Cancel / reschedule */
'use strict';

(async () => {
  const { api, esc, fmtDate, fmtShortDay, GENDER, statusBadge, confirmDialog, notice, todayYmd } = CC;
  await CC.shell('/patient/');

  const noticeEl = document.getElementById('notice');
  const panel = document.getElementById('panel');
  const tabs = { upcoming: document.getElementById('tab-upcoming'), past: document.getElementById('tab-past') };
  let data = { upcoming: [], past: [] };
  let active = 'upcoming';

  const { patient } = await api('/patients/me');
  document.getElementById('greeting').textContent = `Hello, ${patient.fullName.trim().split(/\s+/).pop()}`;
  document.getElementById('p-code').textContent = patient.code;
  document.getElementById('p-phone').textContent = patient.phone;
  document.getElementById('p-email').textContent = patient.email || 'Not given';
  document.getElementById('p-dob').textContent = fmtDate(patient.dob);
  document.getElementById('p-gender').textContent = GENDER[patient.gender];

  function card(a) {
    const today = todayYmd();
    const actions =
      active === 'upcoming' && a.status === 'confirmed'
        ? a.canChange
          ? `<a class="btn secondary small" href="/patient/reschedule.html?id=${a.id}">Reschedule</a>
             <button class="btn secondary small" type="button" data-cancel="${a.id}">Cancel</button>`
          : `<p class="blocked">${esc(a.changeBlockedReason)}</p>`
        : '';
    return `<article class="appt${a.status === 'cancelled' ? ' is-cancelled' : ''}">
      <div class="when">
        <strong>${esc(a.start)}–${esc(a.end)}</strong>
        <span>${a.date === today ? 'Today' : esc(fmtShortDay(a.date))}</span>
      </div>
      <div>
        <h3>Dr. ${esc(a.doctor.fullName)} ${statusBadge(a.status)}</h3>
        <p class="meta">${esc(a.doctor.specialtyName)}${a.service ? `, ${esc(a.service.name)}` : ''}. Appointment ${esc(a.code)}</p>
        <p class="symptoms small"><b>Reason:</b> ${esc(a.symptoms || '')}</p>
        ${a.status === 'cancelled' && a.cancelReason ? `<p class="small muted">Cancelled: ${esc(a.cancelReason)}</p>` : ''}
        ${a.status === 'completed' && a.consultationNotes ? `<p class="small"><b>Doctor’s note:</b> ${esc(a.consultationNotes)}</p>` : ''}
      </div>
      <div class="actions">${actions}</div>
    </article>`;
  }

  function render() {
    tabs.upcoming.textContent = `Upcoming (${data.upcoming.length})`;
    tabs.past.textContent = `History (${data.past.length})`;
    for (const [k, el] of Object.entries(tabs)) el.setAttribute('aria-selected', String(k === active));
    const list = data[active];
    panel.innerHTML = list.length
      ? list.map(card).join('')
      : active === 'upcoming'
        ? '<div class="panel empty">No upcoming appointments. <a href="/find.html">Find a doctor</a> to book one.</div>'
        : '<div class="panel empty">No past visits yet.</div>';
  }

  async function load() {
    data = await api('/appointments/mine');
    render();
  }

  tabs.upcoming.addEventListener('click', () => {
    active = 'upcoming';
    render();
  });
  tabs.past.addEventListener('click', () => {
    active = 'past';
    render();
  });

  panel.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-cancel]');
    if (!btn) return;
    const a = data.upcoming.find((x) => x.id === Number(btn.dataset.cancel));
    const reason = await confirmDialog({
      title: 'Cancel this appointment?',
      body: `Dr. ${a.doctor.fullName}, ${fmtShortDay(a.date)} at ${a.start}. The time will be released for other patients.`,
      field: { label: 'Reason (optional)', placeholder: 'e.g. Feeling better', maxLength: 300 },
      confirmLabel: 'Cancel appointment',
      cancelLabel: 'Keep it',
      danger: true,
    });
    if (reason === null) return;
    try {
      await api(`/appointments/${a.id}/cancel`, { method: 'POST', body: { reason } });
      notice(noticeEl, 'success', `Appointment ${a.code} was cancelled. A confirmation email is on its way.`);
      load();
    } catch (err) {
      notice(noticeEl, 'error', err.message);
      load();
    }
  });

  const flash = new URLSearchParams(location.search).get('moved');
  if (flash) {
    notice(noticeEl, 'success', `Appointment ${flash} was moved to the new time.`);
    history.replaceState(null, '', location.pathname);
  }
  load();
})();
