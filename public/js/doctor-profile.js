/* Public doctor page: profile, weekly hours and the booking calendar (S1.2) */
'use strict';

(async () => {
  const { api, esc, fmtVND, initials, slotBoard, todayYmd, notice } = CC;
  const user = await CC.topbar();
  // Patients (or visitors, who are asked to log in first) book for themselves; staff book for a patient.
  const bookingPage = !user || user.role === 'patient' ? '/patient/book.html' : ['admin', 'receptionist'].includes(user.role) ? '/reception/book.html' : null;

  const id = Number(new URLSearchParams(location.search).get('id'));
  const noticeEl = document.getElementById('notice');
  if (!id) {
    notice(noticeEl, 'error', 'No doctor selected. Go back to the doctor list and choose a doctor.');
    return;
  }

  let doctor;
  try {
    ({ doctor } = await api(`/doctors/${id}`));
  } catch (err) {
    notice(noticeEl, 'error', err.status === 404 ? 'This doctor could not be found.' : err.message);
    return;
  }

  document.title = `Dr. ${doctor.fullName} – ClinicCare`;
  document.getElementById('avatar').textContent = initials(doctor.fullName);
  document.getElementById('doc-name').textContent = `Dr. ${doctor.fullName}${doctor.title ? `, ${doctor.title}` : ''}`;
  document.getElementById('doc-specialty').textContent = doctor.specialtyName;
  document.getElementById('doc-bio').textContent = doctor.bio || '';
  document.getElementById('doc-years').textContent = `${doctor.yearsExperience ?? 0} years`;
  document.getElementById('doc-fee').textContent = fmtVND(doctor.consultationFee);
  document.getElementById('doc-slot').textContent = `${doctor.slotMinutes} minutes`;
  document.getElementById('doc-hours').innerHTML = doctor.schedule.length
    ? doctor.schedule
        .map(
          (d) => `<tr><td>${esc(d.weekdayName)}</td><td>${esc(d.start)}–${esc(d.end)}${
            d.breakStart ? `<div class="muted small">Break ${esc(d.breakStart)}–${esc(d.breakEnd)}</div>` : ''
          }</td></tr>`,
        )
        .join('')
    : '<tr><td class="muted">No working hours set yet.</td></tr>';
  document.getElementById('profile').classList.remove('hidden');
  document.getElementById('calendar-section').classList.remove('hidden');

  // ---- Week navigation ----
  const addDays = CC.addDaysYmd;
  const today = todayYmd();
  const requested = new URLSearchParams(location.search).get('from');
  let from = requested && requested > today ? requested : today;
  const prevBtn = document.getElementById('prev-week');
  const boardEl = document.getElementById('board');

  if (!bookingPage) document.getElementById('board-hint').textContent = 'Free and booked times for the week.';

  async function loadWeek() {
    prevBtn.disabled = from <= today;
    const { calendar } = await api(`/doctors/${id}/slots?from=${from}&days=7`);
    boardEl.innerHTML = slotBoard(calendar, { selectable: Boolean(bookingPage) });
    document.getElementById('updated').textContent = `Live, updated ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  }
  boardEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button.slot');
    if (!btn || !bookingPage) return;
    location.href = `${bookingPage}?doctor=${id}&date=${btn.dataset.date}&start=${btn.dataset.start}`;
  });
  // S4.3 live availability: refresh while the page is open.
  setInterval(() => {
    if (!document.hidden) loadWeek();
  }, 30000);
  prevBtn.addEventListener('click', () => {
    from = addDays(from, -7) < today ? today : addDays(from, -7);
    loadWeek();
  });
  document.getElementById('next-week').addEventListener('click', () => {
    from = addDays(from, 7);
    loadWeek();
  });
  loadWeek();
})();
