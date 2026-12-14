/* S3.1 Book an appointment and reserve its time slot (patient self-service and front desk) */
'use strict';

(async () => {
  const { api, esc, fmtVND, slotBoard, todayYmd, addDaysYmd, fmtLongDate, debounce, notice, clearNotice, showFieldErrors, clearFieldErrors } = CC;
  const staff = location.pathname.startsWith('/reception/');
  await CC.shell(staff ? '/reception/book.html' : '/find.html');

  const params = new URLSearchParams(location.search);
  const root = document.getElementById('booking');
  const today = todayYmd();
  const state = {
    patient: null,
    doctorId: Number(params.get('doctor')) || null,
    date: params.get('date'),
    start: params.get('start'),
    from: params.get('date') && params.get('date') > today ? params.get('date') : today,
  };

  const [{ doctors }, { services }] = await Promise.all([api('/doctors'), api('/services')]);
  const doctorById = (id) => doctors.find((d) => d.id === id);
  if (state.doctorId && !doctorById(state.doctorId)) state.doctorId = null;
  // Jump the calendar to the week of a pre-selected slot.
  if (state.date && state.date > addDaysYmd(today, 6)) state.from = state.date;

  root.innerHTML = `
    <div class="book-grid">
      <form id="book-form" class="stack-lg" novalidate>
        ${
          staff
            ? `<section class="panel stack" id="patient-step">
                <h2 class="step-title"><span class="n">1</span> Patient</h2>
                <div id="patient-chosen" class="hidden row"></div>
                <div id="patient-search" class="field">
                  <label for="patient-q">Search by name, phone or patient ID</label>
                  <input id="patient-q" type="search" autocomplete="off" placeholder="e.g. nguyen van hung or 0901234567">
                  <input type="hidden" name="patientId">
                  <div id="patient-results" class="picker-results hidden" role="listbox" aria-label="Matching patients"></div>
                  <p class="hint">Not registered yet? <a href="/reception/add-patient.html">Add the patient first</a>.</p>
                </div>
              </section>`
            : ''
        }
        <section class="panel stack">
          <h2 class="step-title"><span class="n">${staff ? 2 : 1}</span> Doctor and time</h2>
          <div class="field">
            <label for="doctor">Doctor</label>
            <select id="doctor" name="doctorId">
              <option value="">Choose a doctor</option>
              ${doctors
                .map((d) => `<option value="${d.id}">Dr. ${esc(d.fullName)} (${esc(d.specialtyName)}, ${esc(fmtVND(d.consultationFee))})</option>`)
                .join('')}
            </select>
          </div>
          <div id="time-step" class="stack hidden">
            <div class="panel-head">
              <span class="label">Free times</span>
              <span class="spacer"></span>
              <button class="btn secondary small" type="button" id="prev-week">Previous week</button>
              <button class="btn secondary small" type="button" id="next-week">Next week</button>
            </div>
            <div id="board"></div>
          </div>
        </section>
        <section class="panel stack">
          <h2 class="step-title"><span class="n">${staff ? 3 : 2}</span> Reason for the visit</h2>
          <div class="field">
            <label for="serviceId">Service <span class="optional">(optional)</span></label>
            <select id="serviceId" name="serviceId"><option value="">Consultation only</option></select>
          </div>
          <div class="field">
            <label for="symptoms">Symptoms or notes for the doctor</label>
            <textarea id="symptoms" name="symptoms" maxlength="1000" required placeholder="e.g. Sore throat and mild fever since Monday"></textarea>
          </div>
        </section>
      </form>

      <aside class="panel summary-card stack">
        <h2>Your booking</h2>
        <dl class="dl">
          ${staff ? '<dt>Patient</dt><dd id="sum-patient" class="muted">Not chosen</dd>' : ''}
          <dt>Doctor</dt><dd id="sum-doctor" class="muted">Not chosen</dd>
          <dt>Date</dt><dd id="sum-date" class="muted">Not chosen</dd>
          <dt>Time</dt><dd id="sum-time" class="num muted">Not chosen</dd>
          <dt>Fee</dt><dd id="sum-fee" class="num muted">–</dd>
        </dl>
        <div id="notice" class="hidden"></div>
        <button class="btn" type="submit" form="book-form" id="confirm">Confirm Booking</button>
        <p class="small muted">${
          staff
            ? 'The patient gets an email confirmation if they have an email address on file.'
            : 'You will get a confirmation email, and a reminder 24 hours before the visit. You can reschedule or cancel up to 4 hours before.'
        }</p>
      </aside>
    </div>`;

  const form = document.getElementById('book-form');
  const doctorSel = document.getElementById('doctor');
  const serviceSel = document.getElementById('serviceId');
  const boardEl = document.getElementById('board');
  const noticeEl = document.getElementById('notice');
  const setText = (id, text, muted = false) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('muted', muted);
  };

  function updateSummary() {
    const d = doctorById(state.doctorId);
    if (staff) setText('sum-patient', state.patient ? `${state.patient.fullName} (${state.patient.code})` : 'Not chosen', !state.patient);
    setText('sum-doctor', d ? `Dr. ${d.fullName}, ${d.specialtyName}` : 'Not chosen', !d);
    setText('sum-date', state.date && state.start ? fmtLongDate(state.date) : 'Not chosen', !state.start);
    const slotEnd = state.start && d ? endOf(state.start, d.slotMinutes) : null;
    setText('sum-time', state.start ? `${state.start}–${slotEnd}` : 'Not chosen', !state.start);
    const svc = services.find((s) => String(s.id) === serviceSel.value);
    setText('sum-fee', d ? fmtVND(svc ? svc.fee : d.consultationFee) : '–', !d);
  }
  const endOf = (start, mins) => {
    const [h, m] = start.split(':').map(Number);
    const t = h * 60 + m + mins;
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  };

  // ---- Doctor + calendar ----
  async function loadBoard() {
    if (!state.doctorId) return;
    document.getElementById('prev-week').disabled = state.from <= today;
    const { calendar } = await api(`/doctors/${state.doctorId}/slots?from=${state.from}&days=7`);
    // A pre-selected slot that has been taken in the meantime is dropped.
    if (state.start) {
      const still = calendar.some((d) => d.date === state.date && d.slots.some((s) => s.start === state.start && s.status === 'available'));
      const inView = calendar.some((d) => d.date === state.date);
      if (inView && !still) {
        notice(noticeEl, 'error', 'That time is no longer free. Please choose another one.');
        state.date = state.start = null;
      }
    }
    boardEl.innerHTML = slotBoard(calendar, { selectable: true, selected: state.start ? { date: state.date, start: state.start } : null });
    updateSummary();
  }

  function selectDoctor(id) {
    state.doctorId = id;
    const d = doctorById(id);
    document.getElementById('time-step').classList.toggle('hidden', !d);
    serviceSel.innerHTML =
      '<option value="">Consultation only</option>' +
      (d
        ? services
            .filter((s) => s.specialtyId === d.specialtyId)
            .map((s) => `<option value="${s.id}">${esc(s.name)} (${esc(fmtVND(s.fee))})</option>`)
            .join('')
        : '');
    loadBoard();
    updateSummary();
  }

  doctorSel.addEventListener('change', () => {
    state.date = state.start = null;
    state.from = today;
    selectDoctor(Number(doctorSel.value) || null);
  });
  serviceSel.addEventListener('change', updateSummary);
  boardEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button.slot');
    if (!btn) return;
    state.date = btn.dataset.date;
    state.start = btn.dataset.start;
    clearNotice(noticeEl);
    boardEl.querySelectorAll('button.slot').forEach((b) => {
      const on = b === btn;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-pressed', String(on));
    });
    updateSummary();
  });
  document.getElementById('prev-week').addEventListener('click', () => {
    const prev = addDaysYmd(state.from, -7);
    state.from = prev < today ? today : prev;
    loadBoard();
  });
  document.getElementById('next-week').addEventListener('click', () => {
    state.from = addDaysYmd(state.from, 7);
    loadBoard();
  });

  if (state.doctorId) {
    doctorSel.value = String(state.doctorId);
    selectDoctor(state.doctorId);
  }

  // ---- Patient picker (front desk) ----
  if (staff) {
    const q = document.getElementById('patient-q');
    const results = document.getElementById('patient-results');
    const chosen = document.getElementById('patient-chosen');
    const choose = (p) => {
      state.patient = p;
      form.patientId.value = p ? p.id : '';
      chosen.classList.toggle('hidden', !p);
      document.getElementById('patient-search').classList.toggle('hidden', Boolean(p));
      if (p) {
        chosen.innerHTML = `<span class="band"></span><strong></strong><span class="muted small"></span><button type="button" class="btn link">Change patient</button>`;
        chosen.querySelector('.band').textContent = p.code;
        chosen.querySelector('strong').textContent = p.fullName;
        chosen.querySelector('.muted').textContent = `${p.phone}, age ${p.age}`;
        chosen.querySelector('button').addEventListener('click', () => {
          choose(null);
          q.focus();
        });
      }
      updateSummary();
    };
    const search = debounce(async () => {
      const term = q.value.trim();
      if (!term) {
        results.classList.add('hidden');
        return;
      }
      const { patients } = await api(`/patients?q=${encodeURIComponent(term)}`);
      results.classList.remove('hidden');
      results.innerHTML = patients.length
        ? patients
            .slice(0, 8)
            .map((p, i) => `<button type="button" role="option" data-i="${i}"><span class="band">${esc(p.code)}</span><span><strong>${esc(p.fullName)}</strong><br><span class="small muted">${esc(p.phone)}, age ${p.age}</span></span></button>`)
            .join('')
        : '<p class="empty small">No patient found. <a href="/reception/add-patient.html">Add a new patient</a>.</p>';
      results.onclick = (e) => {
        const b = e.target.closest('button[data-i]');
        if (b) {
          choose(patients[Number(b.dataset.i)]);
          results.classList.add('hidden');
          q.value = '';
        }
      };
    }, 250);
    q.addEventListener('input', search);
    const preset = Number(params.get('patient'));
    if (preset) {
      api(`/patients/${preset}`).then(({ patient }) => choose(patient)).catch(() => {});
    }
  }

  // ---- Confirm ----
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearNotice(noticeEl);
    clearFieldErrors(form);
    if (staff && !state.patient) return notice(noticeEl, 'error', 'Choose the patient first.');
    if (!state.doctorId) return notice(noticeEl, 'error', 'Choose a doctor.');
    if (!state.start) return notice(noticeEl, 'error', 'Choose a free time on the calendar.');
    if (!form.symptoms.value.trim()) {
      showFieldErrors(form, { symptoms: 'Describe the symptoms or reason for the visit.' });
      return;
    }
    const btn = document.getElementById('confirm');
    btn.disabled = true;
    btn.classList.add('busy');
    try {
      const { appointment: a, emailQueued } = await api('/appointments', {
        method: 'POST',
        body: {
          patientId: staff ? state.patient.id : undefined,
          doctorId: state.doctorId,
          serviceId: serviceSel.value || null,
          date: state.date,
          start: state.start,
          symptoms: form.symptoms.value,
        },
      });
      showSuccess(a, emailQueued);
    } catch (err) {
      notice(noticeEl, 'error', err.message);
      showFieldErrors(form, err.fields);
      if (err.status === 409) {
        state.date = state.start = null;
        loadBoard();
      }
      btn.disabled = false;
      btn.classList.remove('busy');
    }
  });

  function showSuccess(a, emailQueued) {
    root.innerHTML = `
      <section class="panel success-panel stack" role="status">
        <span class="badge confirmed">Confirmed</span>
        <h2>Booking confirmed</h2>
        <dl class="dl">
          <dt>Appointment</dt><dd><span class="band"></span></dd>
          ${staff ? '<dt>Patient</dt><dd id="ok-patient"></dd>' : ''}
          <dt>Date</dt><dd id="ok-date"></dd>
          <dt>Time</dt><dd id="ok-time" class="num"></dd>
          <dt>Doctor</dt><dd id="ok-doctor"></dd>
          <dt>Reason</dt><dd id="ok-reason"></dd>
        </dl>
        <p class="muted" id="ok-email"></p>
        <div class="row">
          ${
            staff
              ? '<a class="btn" href="/reception/book.html">Book another</a><a class="btn secondary" href="/reception/">Today’s appointments</a>'
              : '<a class="btn" href="/patient/">View my appointments</a><a class="btn secondary" href="/find.html">Find another doctor</a>'
          }
        </div>
      </section>`;
    root.querySelector('.band').textContent = a.code;
    if (staff) document.getElementById('ok-patient').textContent = `${a.patient.fullName} (${a.patient.code})`;
    document.getElementById('ok-date').textContent = fmtLongDate(a.date);
    document.getElementById('ok-time').textContent = `${a.start}–${a.end}`;
    document.getElementById('ok-doctor').textContent = `Dr. ${a.doctor.fullName}, ${a.doctor.specialtyName}`;
    document.getElementById('ok-reason').textContent = a.symptoms;
    document.getElementById('ok-email').textContent = emailQueued
      ? `A confirmation email is on its way to ${a.patient.email}.`
      : 'No email address on file, so no confirmation email was sent.';
  }
})();
