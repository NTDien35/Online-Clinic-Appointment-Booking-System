/* S4.1 Keyword search + S4.2 filters (specialty, fee, available date) */
'use strict';

(async () => {
  const { api, esc, fmtVND, initials, debounce, todayYmd, addDaysYmd, fmtShortDay } = CC;
  CC.topbar();

  const els = {
    form: document.getElementById('search-form'),
    q: document.getElementById('q'),
    specialty: document.getElementById('specialty'),
    maxFee: document.getElementById('maxFee'),
    date: document.getElementById('date'),
    meta: document.getElementById('meta'),
    note: document.getElementById('symptom-note'),
    doctors: document.getElementById('doctors'),
    services: document.getElementById('services'),
  };
  els.date.min = todayYmd();

  const { specialties } = await api('/specialties');
  els.specialty.insertAdjacentHTML('beforeend', specialties.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join(''));

  // Restore state from the URL so results can be shared or reloaded.
  const params = new URLSearchParams(location.search);
  els.q.value = params.get('q') || '';
  els.specialty.value = params.get('specialtyId') || '';
  els.maxFee.value = params.get('maxFee') || '';
  els.date.value = params.get('date') || '';

  let requestNo = 0;
  async function run() {
    const qs = new URLSearchParams();
    if (els.q.value.trim()) qs.set('q', els.q.value.trim());
    if (els.specialty.value) qs.set('specialtyId', els.specialty.value);
    if (els.maxFee.value) qs.set('maxFee', els.maxFee.value);
    if (els.date.value) qs.set('date', els.date.value);
    history.replaceState(null, '', qs.toString() ? `?${qs}` : location.pathname);

    const mine = ++requestNo;
    let data;
    try {
      data = await api(`/search?${qs}`);
    } catch (err) {
      els.meta.textContent = err.message;
      return;
    }
    if (mine !== requestNo) return;

    const filters = [els.specialty.value && 'specialty', els.maxFee.value && 'fee', els.date.value && 'date'].filter(Boolean);
    els.meta.textContent =
      `${data.doctors.length} doctor${data.doctors.length === 1 ? '' : 's'} and ${data.services.length} service${data.services.length === 1 ? '' : 's'}` +
      (filters.length ? `, filtered by ${filters.join(', ')}` : '');

    if (data.symptomMatches.length) {
      els.note.textContent = `Symptom match: ${data.symptomMatches.map((m) => m.specialtyName).join(', ')}.`;
      els.note.classList.remove('hidden');
    } else {
      els.note.classList.add('hidden');
    }

    const today = todayYmd();
    els.doctors.innerHTML = data.doctors.length
      ? data.doctors
          .map((d) => {
            const when = els.date.value
              ? `<strong>${d.freeSlotsOnDate} free slot${d.freeSlotsOnDate === 1 ? '' : 's'}</strong>${esc(fmtShortDay(els.date.value))}`
              : d.nextAvailable
                ? `<strong>${esc(d.nextAvailable.start)}</strong>${d.nextAvailable.date === today ? 'Next free today' : `Next free ${esc(fmtShortDay(d.nextAvailable.date))}`}`
                : 'No free time in the next 2 weeks';
            const link = `/doctor-profile.html?id=${d.id}${els.date.value ? `&from=${els.date.value}` : ''}`;
            return `<article class="result-row">
              <div class="avatar" aria-hidden="true">${esc(initials(d.fullName))}</div>
              <div>
                <h3><a href="${link}">Dr. ${esc(d.fullName)}</a></h3>
                <p class="small muted">${esc(d.specialtyName)}, ${d.yearsExperience ?? 0} years’ experience</p>
                <p class="small">Consultation <strong class="num">${esc(fmtVND(d.consultationFee))}</strong></p>
              </div>
              <div class="next">${when}<div><a href="${link}">Book</a></div></div>
            </article>`;
          })
          .join('')
      : `<p class="empty">No doctor matches${els.q.value.trim() ? ` “${esc(els.q.value.trim())}”` : ''}${filters.length ? ' with these filters' : ''}. Try fewer words or clear the filters.</p>`;

    els.services.innerHTML = data.services.length
      ? data.services
          .map(
            (s) => `<tr>
              <td><strong>${esc(s.name)}</strong></td>
              <td>${esc(s.specialtyName)}</td>
              <td class="right num">${s.durationMinutes} min</td>
              <td class="right num">${esc(fmtVND(s.fee))}</td>
            </tr>`,
          )
          .join('')
      : '<tr><td colspan="4" class="empty">No matching services.</td></tr>';
  }

  const runSoon = debounce(run, 250);
  els.q.addEventListener('input', runSoon);
  els.form.addEventListener('submit', (e) => {
    e.preventDefault();
    run();
  });
  for (const el of [els.specialty, els.maxFee, els.date]) el.addEventListener('change', run);
  document.querySelectorAll('[data-day]').forEach((b) =>
    b.addEventListener('click', () => {
      els.date.value = addDaysYmd(todayYmd(), Number(b.dataset.day));
      run();
    }),
  );
  document.getElementById('clear').addEventListener('click', () => {
    els.specialty.value = '';
    els.maxFee.value = '';
    els.date.value = '';
    run();
  });
  run();
})();
