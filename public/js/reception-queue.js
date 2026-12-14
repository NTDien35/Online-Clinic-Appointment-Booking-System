/* S3.2 Check in patients and complete appointments (front-desk daily list) · S6.3 Export to CSV */
'use strict';

(async () => {
  const { api, esc, todayYmd, fmtLongDate, statusBadge, confirmDialog, notice, clearNotice, debounce } = CC;
  await CC.shell('/reception/');

  const els = {
    date: document.getElementById('date'),
    doctor: document.getElementById('doctor'),
    status: document.getElementById('status'),
    q: document.getElementById('q'),
    rows: document.getElementById('rows'),
    counts: document.getElementById('counts'),
    title: document.getElementById('title'),
    notice: document.getElementById('notice'),
    updated: document.getElementById('updated'),
  };
  const params = new URLSearchParams(location.search);
  els.date.value = params.get('date') || todayYmd();

  const { doctors } = await api('/doctors');
  els.doctor.insertAdjacentHTML('beforeend', doctors.map((d) => `<option value="${d.id}">Dr. ${esc(d.fullName)}</option>`).join(''));

  let list = [];

  async function load() {
    const qs = new URLSearchParams({ date: els.date.value || todayYmd() });
    if (els.doctor.value) qs.set('doctorId', els.doctor.value);
    if (els.status.value) qs.set('status', els.status.value);
    if (els.q.value.trim()) qs.set('q', els.q.value.trim());
    const data = await api(`/appointments?${qs}`);
    // S6.3 the CSV follows the same day, doctor and status filters (without the text search).
    const csvQs = new URLSearchParams(qs);
    csvQs.delete('q');
    document.getElementById('export-csv').href = `/api/appointments/export.csv?${csvQs}`;
    list = els.status.value ? data.appointments : data.appointments.filter((a) => a.status !== 'cancelled');

    const isToday = data.date === todayYmd();
    els.title.textContent = isToday ? 'Today’s appointments' : `Appointments on ${fmtLongDate(data.date)}`;
    const c = data.counts;
    els.counts.innerHTML = [
      ['confirmed', 'waiting'],
      ['checked_in', 'checked in'],
      ['completed', 'completed'],
      ['cancelled', 'cancelled'],
    ]
      .map(([k, label]) => `<span class="pill"><strong class="num">${c[k]}</strong> ${label}</span>`)
      .join('');

    els.rows.innerHTML = list.length
      ? list
          .map((a) => {
            let action = '';
            if (a.status === 'confirmed' && isToday) action = `<button class="btn small" data-act="check-in" data-id="${a.id}">Check in</button>`;
            if (a.status === 'checked_in') action = `<button class="btn small" data-act="complete" data-id="${a.id}">Complete</button>`;
            if (a.status === 'confirmed') action += `<button class="btn secondary small" data-act="cancel" data-id="${a.id}">Cancel</button>`;
            return `<tr>
              <td class="num"><strong>${esc(a.start)}</strong><div class="small muted">${esc(a.code)}</div></td>
              <td><a href="/reception/patient.html?id=${a.patient.id}"><strong>${esc(a.patient.fullName)}</strong></a>
                  <div class="small muted num">${esc(a.patient.code)}, ${esc(a.patient.phone)}</div>
                  ${a.patient.allergies ? `<span class="allergy">Allergy: ${esc(a.patient.allergies)}</span>` : ''}</td>
              <td>Dr. ${esc(a.doctor.fullName)}<div class="small muted">${esc(a.doctor.specialtyName)}</div></td>
              <td class="sym">${esc(a.symptoms || '')}</td>
              <td>${statusBadge(a.status)}</td>
              <td><div class="actions">${action}</div></td>
            </tr>`;
          })
          .join('')
      : `<tr><td colspan="6" class="empty">No appointments${els.q.value.trim() || els.doctor.value || els.status.value ? ' match these filters' : ' on this day'}.</td></tr>`;
    els.updated.textContent = `Updated ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}. Refreshes every 20 seconds.`;
  }

  els.rows.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const a = list.find((x) => x.id === Number(btn.dataset.id));
    clearNotice(els.notice);
    try {
      if (btn.dataset.act === 'check-in') {
        btn.disabled = true;
        await api(`/appointments/${a.id}/check-in`, { method: 'POST' });
        notice(els.notice, 'success', `${a.patient.fullName} is checked in for ${a.start} with Dr. ${a.doctor.fullName}.`);
      } else if (btn.dataset.act === 'complete') {
        const notes = await confirmDialog({
          title: 'Complete this visit?',
          body: `${a.patient.fullName} with Dr. ${a.doctor.fullName} at ${a.start}.`,
          field: { label: 'Consultation notes (optional)', placeholder: 'e.g. Prescribed antibiotics for 5 days', maxLength: 2000 },
          confirmLabel: 'Mark as Completed',
        });
        if (notes === null) return;
        await api(`/appointments/${a.id}/complete`, { method: 'POST', body: { notes } });
        notice(els.notice, 'success', `Visit ${a.code} marked as Completed.`);
      } else if (btn.dataset.act === 'cancel') {
        const reason = await confirmDialog({
          title: 'Cancel this appointment?',
          body: `${a.patient.fullName} with Dr. ${a.doctor.fullName} at ${a.start}. The slot becomes free again.`,
          field: { label: 'Reason', placeholder: 'e.g. Patient called to cancel', maxLength: 300 },
          confirmLabel: 'Cancel appointment',
          cancelLabel: 'Keep it',
          danger: true,
        });
        if (reason === null) return;
        await api(`/appointments/${a.id}/cancel`, { method: 'POST', body: { reason } });
        notice(els.notice, 'success', `Appointment ${a.code} was cancelled.`);
      }
    } catch (err) {
      notice(els.notice, 'error', err.message);
    }
    load();
  });

  for (const el of [els.date, els.doctor, els.status]) el.addEventListener('change', load);
  els.q.addEventListener('input', debounce(load, 250));
  document.getElementById('filters').addEventListener('submit', (e) => {
    e.preventDefault();
    load();
  });
  setInterval(() => {
    if (!document.hidden && !document.querySelector('dialog[open]')) load();
  }, 20000);
  load();
})();
