/* S2.2 Search patient records by name, phone, or ID */
'use strict';

(async () => {
  const { api, esc, fmtDate, GENDER, SOURCE, debounce } = CC;
  await CC.shell('/reception/patients.html');

  const form = document.getElementById('search-form');
  const input = document.getElementById('q');
  const resultsEl = document.getElementById('results');
  const metaEl = document.getElementById('meta');

  input.value = new URLSearchParams(location.search).get('q') || '';
  let lastRequest = 0;

  async function search() {
    const q = input.value.trim();
    const requestId = ++lastRequest;
    const started = performance.now();
    const { patients, count } = await api(`/patients?q=${encodeURIComponent(q)}`);
    if (requestId !== lastRequest) return; // a newer search already finished
    const ms = Math.round(performance.now() - started);
    history.replaceState(null, '', q ? `?q=${encodeURIComponent(q)}` : location.pathname);

    metaEl.textContent = q
      ? `${count} matching patient${count === 1 ? '' : 's'} (${ms} ms)`
      : 'Most recently registered patients';

    resultsEl.innerHTML = patients.length
      ? patients
          .map(
            (p) => `<tr>
              <td><span class="band">${esc(p.code)}</span></td>
              <td><a href="/reception/patient.html?id=${p.id}"><strong>${esc(p.fullName)}</strong></a></td>
              <td class="num">${esc(p.phone)}</td>
              <td class="num">${esc(fmtDate(p.dob))} <span class="muted small">(${p.age})</span></td>
              <td>${esc(GENDER[p.gender])}</td>
              <td>${esc(SOURCE[p.source])}</td>
            </tr>`,
          )
          .join('')
      : `<tr><td colspan="6" class="empty">No patient matches “${esc(q)}”. Check the spelling or phone number, or <a href="/reception/add-patient.html">add a new patient</a>.</td></tr>`;
  }

  const searchSoon = debounce(search, 250);
  input.addEventListener('input', searchSoon);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    search();
  });
  search();
})();
