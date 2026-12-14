/* Public booking portal: services catalog (S1.1), doctors and their next free time (S1.2) */
'use strict';

(async () => {
  const { api, esc, fmtVND, fmtDayShort, todayYmd, initials, firstFreeSlot } = CC;
  CC.topbar();

  const [{ services }, { specialties }, { doctors }] = await Promise.all([
    api('/services'),
    api('/specialties'),
    api('/doctors'),
  ]);

  // ---- Services with specialty filter ----
  const filtersEl = document.getElementById('specialty-filters');
  const bodyEl = document.getElementById('services-body');
  const countEl = document.getElementById('service-count');
  let activeSpecialty = 0;

  const withServices = specialties.filter((s) => s.serviceCount > 0);
  filtersEl.innerHTML = [{ id: 0, name: 'All specialties' }, ...withServices]
    .map((s) => `<button type="button" data-id="${s.id}" aria-pressed="${s.id === 0}">${esc(s.name)}</button>`)
    .join('');
  filtersEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    activeSpecialty = Number(btn.dataset.id);
    filtersEl.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    renderServices();
  });

  function renderServices() {
    const list = activeSpecialty ? services.filter((s) => s.specialtyId === activeSpecialty) : services;
    countEl.textContent = `${list.length} service${list.length === 1 ? '' : 's'}`;
    bodyEl.innerHTML = list.length
      ? list
          .map(
            (s) => `<tr>
              <td><strong>${esc(s.name)}</strong>${s.description ? `<div class="muted small">${esc(s.description)}</div>` : ''}</td>
              <td>${esc(s.specialtyName)}</td>
              <td class="right num">${s.durationMinutes} min</td>
              <td class="right num">${esc(fmtVND(s.fee))}</td>
            </tr>`,
          )
          .join('')
      : '<tr><td colspan="4" class="empty">No services in this specialty yet.</td></tr>';
  }
  renderServices();

  // ---- Doctors ----
  document.getElementById('doctor-list').innerHTML = doctors.length
    ? doctors
        .map(
          (d) => `<article class="doctor-row">
            <div class="avatar" aria-hidden="true">${esc(initials(d.fullName))}</div>
            <div>
              <h3><a href="/doctor-profile.html?id=${d.id}">Dr. ${esc(d.fullName)}</a></h3>
              <p class="facts">${esc(d.specialtyName)}, ${d.yearsExperience ?? 0} years’ experience</p>
              <p class="small">Consultation ${esc(fmtVND(d.consultationFee))}</p>
              <p class="small"><a href="/doctor-profile.html?id=${d.id}">See free times and book</a></p>
            </div>
          </article>`,
        )
        .join('')
    : '<p class="empty">No doctors listed yet.</p>';

  // ---- Next free time per doctor ----
  const nextEl = document.getElementById('next-free');
  const calendars = await Promise.all(doctors.map((d) => api(`/doctors/${d.id}/slots?days=14`)));
  const rows = doctors
    .map((d, i) => ({ doctor: d, slot: firstFreeSlot(calendars[i].calendar) }))
    .sort((a, b) => {
      if (!a.slot) return 1;
      if (!b.slot) return -1;
      return (a.slot.date + a.slot.start).localeCompare(b.slot.date + b.slot.start);
    });
  const today = todayYmd();
  nextEl.innerHTML = rows
    .map(
      ({ doctor, slot }) => `<li>
        <div>
          <a class="doc-name" href="/doctor-profile.html?id=${doctor.id}">Dr. ${esc(doctor.fullName)}</a>
          <div class="muted small">${esc(doctor.specialtyName)}</div>
        </div>
        <div class="when">${
          slot
            ? `<strong>${esc(slot.start)}</strong><span class="muted small">${slot.date === today ? 'Today' : esc(`${slot.weekdayName.slice(0, 3)} ${fmtDayShort(slot.date)}`)}</span>`
            : '<span class="muted small">No free time in the next 2 weeks</span>'
        }</div>
      </li>`,
    )
    .join('');
})().catch((err) => {
  console.error(err);
  document.getElementById('services-body').innerHTML =
    '<tr><td colspan="4" class="empty">Could not load the catalog. Refresh the page to try again.</td></tr>';
});
