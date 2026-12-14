/* S3.3 Reschedule an upcoming appointment to another free slot of the same doctor */
'use strict';

(async () => {
  const { api, slotBoard, todayYmd, addDaysYmd, fmtLongDate, notice } = CC;
  await CC.shell('/patient/');

  const id = Number(new URLSearchParams(location.search).get('id'));
  const noticeEl = document.getElementById('notice');
  const boardEl = document.getElementById('board');
  const confirmBtn = document.getElementById('confirm');
  let appt;
  try {
    ({ appointment: appt } = await api(`/appointments/${id}`));
  } catch (err) {
    notice(noticeEl, 'error', err.status === 404 || err.status === 403 ? 'This appointment could not be found.' : err.message);
    document.getElementById('picker').classList.add('hidden');
    return;
  }

  document.getElementById('current').textContent =
    `Now: ${fmtLongDate(appt.date)}, ${appt.start}–${appt.end} with Dr. ${appt.doctor.fullName} (${appt.code}).`;
  if (!appt.canChange) {
    notice(noticeEl, 'error', appt.changeBlockedReason);
    document.getElementById('picker').classList.add('hidden');
    return;
  }

  const today = todayYmd();
  let from = today;
  let chosen = null;

  async function load() {
    document.getElementById('prev-week').disabled = from <= today;
    const { calendar } = await api(`/doctors/${appt.doctor.id}/slots?from=${from}&days=7`);
    boardEl.innerHTML = slotBoard(calendar, { selectable: true, selected: chosen });
  }
  boardEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button.slot');
    if (!btn) return;
    chosen = { date: btn.dataset.date, start: btn.dataset.start };
    boardEl.querySelectorAll('button.slot').forEach((b) => {
      b.classList.toggle('selected', b === btn);
      b.setAttribute('aria-pressed', String(b === btn));
    });
    document.getElementById('chosen').textContent = `New time: ${fmtLongDate(chosen.date)} at ${chosen.start}`;
    confirmBtn.disabled = false;
  });
  document.getElementById('prev-week').addEventListener('click', () => {
    from = addDaysYmd(from, -7) < today ? today : addDaysYmd(from, -7);
    load();
  });
  document.getElementById('next-week').addEventListener('click', () => {
    from = addDaysYmd(from, 7);
    load();
  });
  confirmBtn.addEventListener('click', async () => {
    if (!chosen) return;
    confirmBtn.disabled = true;
    try {
      await api(`/appointments/${id}/reschedule`, { method: 'POST', body: chosen });
      location.href = `/patient/?moved=${encodeURIComponent(appt.code)}`;
    } catch (err) {
      notice(noticeEl, 'error', err.message);
      chosen = null;
      document.getElementById('chosen').textContent = '';
      load();
    }
  });
  load();
})();
