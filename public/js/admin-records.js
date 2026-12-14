/* S1.4 Filter service and doctor schedule records (with total count) */
'use strict';

(async () => {
  const { api, esc, fmtVND } = CC;
  await CC.shell('/admin/records.html');

  const specialty = document.getElementById('specialty');
  const status = document.getElementById('status');
  const { specialties } = await api('/specialties');
  specialty.insertAdjacentHTML('beforeend', specialties.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join(''));

  const params = new URLSearchParams(location.search);
  specialty.value = params.get('specialtyId') || '';
  status.value = params.get('status') || '';

  const pill = (active, on, off) => `<span class="badge ${active ? 'completed' : 'cancelled'}">${active ? on : off}</span>`;

  async function load() {
    const qs = new URLSearchParams();
    if (specialty.value) qs.set('specialtyId', specialty.value);
    history.replaceState(null, '', `?${new URLSearchParams({ ...(specialty.value && { specialtyId: specialty.value }), ...(status.value && { status: status.value }) })}`);
    const sQs = new URLSearchParams(qs);
    const dQs = new URLSearchParams(qs);
    if (status.value) {
      sQs.set('status', status.value);
      dQs.set('status', status.value === 'active' ? 'active' : 'inactive');
    }
    const [svc, docs] = await Promise.all([api(`/admin/services?${sQs}`), api(`/admin/doctor-schedules?${dQs}`)]);

    document.getElementById('service-count').textContent = `${svc.total} record${svc.total === 1 ? '' : 's'}`;
    document.getElementById('services').innerHTML = svc.services.length
      ? svc.services
          .map(
            (s) => `<tr>
              <td><strong>${esc(s.name)}</strong></td>
              <td>${esc(s.specialtyName)}</td>
              <td class="right num">${s.durationMinutes} min</td>
              <td class="right num">${esc(fmtVND(s.fee))}</td>
              <td class="right num">${s.bookingCount}</td>
              <td>${pill(s.status === 'active', 'Active', 'Archived')}</td>
            </tr>`,
          )
          .join('')
      : '<tr><td colspan="6" class="empty">No services match these filters.</td></tr>';

    document.getElementById('doctor-count').textContent = `${docs.total} record${docs.total === 1 ? '' : 's'}`;
    document.getElementById('doctors').innerHTML = docs.doctors.length
      ? docs.doctors
          .map(
            (d) => `<tr>
              <td><a href="/admin/schedules.html?doctor=${d.id}"><strong>Dr. ${esc(d.fullName)}</strong></a></td>
              <td>${esc(d.specialtyName)}</td>
              <td class="small num">${
                d.workingDays.length
                  ? d.workingDays.map((w) => `${esc(w.weekdayName.slice(0, 3))} ${esc(w.start)}–${esc(w.end)}`).join('<br>')
                  : '<span class="muted">No working hours</span>'
              }</td>
              <td class="right num">${d.slotMinutes} min</td>
              <td>${pill(d.status === 'active', 'Active', 'Not working')}</td>
            </tr>`,
          )
          .join('')
      : '<tr><td colspan="5" class="empty">No doctors match these filters.</td></tr>';
  }

  specialty.addEventListener('change', load);
  status.addEventListener('change', load);
  document.getElementById('clear').addEventListener('click', () => {
    specialty.value = '';
    status.value = '';
    load();
  });
  document.getElementById('filters').addEventListener('submit', (e) => {
    e.preventDefault();
    load();
  });
  load();
})();
