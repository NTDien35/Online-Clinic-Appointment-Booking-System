/* S1.1 Add medical services to the catalog · S1.3 Archive (disable) and restore services */
'use strict';

(async () => {
  const { api, esc, fmtVND, notice, clearNotice, showFieldErrors, clearFieldErrors, formData, confirmDialog } = CC;
  await CC.shell('/admin/services.html');

  const form = document.getElementById('service-form');
  const noticeEl = document.getElementById('notice');
  const catalogNotice = document.getElementById('catalog-notice');
  const catalogEl = document.getElementById('catalog');
  const feePreview = document.getElementById('fee-preview');

  const { specialties } = await api('/specialties');
  form.specialtyId.insertAdjacentHTML(
    'beforeend',
    specialties.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join(''),
  );

  form.fee.addEventListener('input', () => {
    const v = Number(form.fee.value);
    feePreview.textContent = form.fee.value !== '' && Number.isFinite(v) ? fmtVND(v) : '';
  });
  form.addEventListener('reset', () => {
    clearFieldErrors(form);
    feePreview.textContent = '';
  });

  let highlightId = null;
  let services = [];
  const statusBadge = (s) =>
    s.status === 'active' ? '<span class="badge completed">Active</span>' : '<span class="badge cancelled">Archived</span>';

  async function loadCatalog() {
    // Admin view: active and archived services (S1.3 keeps archived ones in the records).
    ({ services } = await api('/admin/services'));
    const active = services.filter((s) => s.status === 'active').length;
    document.getElementById('catalog-count').textContent = `${active} active, ${services.length - active} archived`;
    // Active first, newest first, so a just-added service is easy to spot.
    services.sort((a, b) => (a.status === b.status ? b.id - a.id : a.status === 'active' ? -1 : 1));
    catalogEl.innerHTML = services.length
      ? services
          .map(
            (s) => `<tr class="${[s.id === highlightId ? 'highlight' : '', s.status === 'archived' ? 'archived' : ''].join(' ').trim()}">
              <td><strong>${esc(s.name)}</strong></td>
              <td>${esc(s.specialtyName)}</td>
              <td class="right num">${s.durationMinutes} min</td>
              <td class="right num">${esc(fmtVND(s.fee))}</td>
              <td>${statusBadge(s)}</td>
              <td><div class="actions">${
                s.status === 'active'
                  ? `<button class="btn secondary small" data-act="archive" data-id="${s.id}">Disable / Archive</button>`
                  : `<button class="btn secondary small" data-act="restore" data-id="${s.id}">Restore</button>`
              }</div></td>
            </tr>`,
          )
          .join('')
      : '<tr><td colspan="6" class="empty">No services yet. Add the first one with the form.</td></tr>';
  }
  loadCatalog();

  catalogEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const s = services.find((x) => x.id === Number(btn.dataset.id));
    clearNotice(catalogNotice);
    try {
      if (btn.dataset.act === 'archive') {
        const ok = await confirmDialog({
          title: `Archive “${s.name}”?`,
          body: 'Patients will no longer see or book this service. It stays in the admin records and you can restore it later. Appointments that are already booked are kept.',
          confirmLabel: 'Disable / Archive',
          cancelLabel: 'Keep it active',
          danger: true,
        });
        if (ok === null) return;
        const res = await api(`/services/${s.id}/archive`, { method: 'POST' });
        notice(
          catalogNotice,
          'success',
          `“${s.name}” is archived and hidden from the booking portal.${res.upcomingBookings ? ` ${res.upcomingBookings} upcoming booking(s) for it are kept.` : ''}`,
        );
      } else {
        await api(`/services/${s.id}/restore`, { method: 'POST' });
        notice(catalogNotice, 'success', `“${s.name}” is active again and visible on the booking portal.`);
      }
      highlightId = s.id;
    } catch (err) {
      notice(catalogNotice, 'error', err.message);
    }
    loadCatalog();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearNotice(noticeEl);
    clearFieldErrors(form);
    const data = formData(form);
    const body = {
      name: data.name,
      specialtyId: data.specialtyId ? Number(data.specialtyId) : '',
      durationMinutes: data.durationMinutes === '' ? '' : Number(data.durationMinutes),
      fee: data.fee === '' ? '' : Number(data.fee),
      description: data.description,
    };
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const { service } = await api('/services', { method: 'POST', body });
      highlightId = service.id;
      form.reset();
      notice(noticeEl, 'success', `“${service.name}” was added. Patients can now see it on the booking portal.`);
      await loadCatalog();
    } catch (err) {
      notice(noticeEl, 'error', err.message);
      showFieldErrors(form, err.fields);
    } finally {
      btn.disabled = false;
    }
  });
})();
