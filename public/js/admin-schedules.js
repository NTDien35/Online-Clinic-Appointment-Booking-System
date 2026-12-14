/* S1.2 Configure doctors' weekly schedules and time slots */
'use strict';

(async () => {
  const { api, esc, notice, clearNotice, slotBoard, fmtDateTime } = CC;
  await CC.shell('/admin/schedules.html');

  const DAYS = [1, 2, 3, 4, 5, 6, 0]; // Monday first
  const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  const doctorSelect = document.getElementById('doctor');
  const form = document.getElementById('schedule-form');
  const weekEl = document.getElementById('week');
  const noticeEl = document.getElementById('notice');
  const previewEl = document.getElementById('preview');

  const { doctors } = await api('/doctors');
  doctorSelect.innerHTML = doctors
    .map((d) => `<option value="${d.id}">Dr. ${esc(d.fullName)} (${esc(d.specialtyName)})</option>`)
    .join('');
  const requested = Number(new URLSearchParams(location.search).get('doctor'));
  if (doctors.some((d) => d.id === requested)) doctorSelect.value = String(requested);

  function renderWeek(schedule) {
    const byDay = new Map(schedule.map((s) => [s.weekday, s]));
    weekEl.innerHTML = DAYS.map((wd) => {
      const s = byDay.get(wd);
      const v = (x) => esc(x ?? '');
      return `<tr data-weekday="${wd}" class="${s ? '' : 'off'}">
          <td class="day-name">${NAMES[wd]}</td>
          <td><label class="toggle"><input type="checkbox" data-k="working" ${s ? 'checked' : ''} aria-label="${NAMES[wd]} is a working day"> Works</label></td>
          <td><input type="time" data-k="start" value="${v(s?.start ?? '08:00')}" aria-label="${NAMES[wd]} start"></td>
          <td><input type="time" data-k="end" value="${v(s?.end ?? '17:00')}" aria-label="${NAMES[wd]} end"></td>
          <td><input type="time" data-k="breakStart" value="${v(s?.breakStart)}" aria-label="${NAMES[wd]} break start"></td>
          <td><input type="time" data-k="breakEnd" value="${v(s?.breakEnd)}" aria-label="${NAMES[wd]} break end"></td>
        </tr>`;
    }).join('');
  }

  weekEl.addEventListener('change', (e) => {
    if (e.target.dataset.k === 'working') {
      e.target.closest('tr').classList.toggle('off', !e.target.checked);
    }
  });

  function clearRowErrors() {
    weekEl.querySelectorAll('.row-error').forEach((r) => r.remove());
  }

  function showRowErrors(fields) {
    clearRowErrors();
    for (const [key, message] of Object.entries(fields)) {
      const m = key.match(/^days\.(\d)$/);
      const tr = m && weekEl.querySelector(`tr[data-weekday="${m[1]}"]`);
      if (tr) tr.insertAdjacentHTML('afterend', `<tr class="row-error"><td></td><td colspan="5">${esc(message)}</td></tr>`);
    }
  }

  async function loadDoctor() {
    clearNotice(noticeEl);
    clearRowErrors();
    const id = doctorSelect.value;
    const [{ doctor }, { calendar }] = await Promise.all([api(`/doctors/${id}`), api(`/doctors/${id}/slots?days=7`)]);
    form.slotMinutes.value = String(doctor.slotMinutes);
    renderWeek(doctor.schedule);
    document.getElementById('last-updated').textContent = doctor.scheduleUpdatedAt
      ? `Last updated ${fmtDateTime(doctor.scheduleUpdatedAt)}`
      : 'Not set yet';
    document.getElementById('public-link').href = `/doctor-profile.html?id=${doctor.id}`;
    previewEl.innerHTML = slotBoard(calendar);
    history.replaceState(null, '', `?doctor=${doctor.id}`);
  }
  doctorSelect.addEventListener('change', loadDoctor);
  await loadDoctor();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearNotice(noticeEl);
    clearRowErrors();
    const days = [...weekEl.querySelectorAll('tr[data-weekday]')]
      .filter((tr) => tr.querySelector('[data-k=working]').checked)
      .map((tr) => {
        const val = (k) => tr.querySelector(`[data-k=${k}]`).value;
        return {
          weekday: Number(tr.dataset.weekday),
          start: val('start'),
          end: val('end'),
          breakStart: val('breakStart') || null,
          breakEnd: val('breakEnd') || null,
        };
      });
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const { doctor, calendar } = await api(`/doctors/${doctorSelect.value}/schedule`, {
        method: 'PUT',
        body: { slotMinutes: Number(form.slotMinutes.value), days },
      });
      const slotCount = calendar.reduce((n, d) => n + d.slots.length, 0);
      notice(noticeEl, 'success', `Schedule updated for Dr. ${doctor.fullName}. ${slotCount} free slots are now open in the next 7 days.`);
      renderWeek(doctor.schedule);
      document.getElementById('last-updated').textContent = `Last updated ${fmtDateTime(doctor.scheduleUpdatedAt)}`;
      previewEl.innerHTML = slotBoard(calendar);
    } catch (err) {
      notice(noticeEl, 'error', err.message);
      showRowErrors(err.fields || {});
    } finally {
      btn.disabled = false;
    }
  });
})();
