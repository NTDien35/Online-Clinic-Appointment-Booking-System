/* S5.1 Log in and go to the role-specific dashboard */
'use strict';

(async () => {
  const { api, esc, notice, clearNotice, showFieldErrors, clearFieldErrors, BRAND_MARK } = CC;
  const brand = document.getElementById('brand');
  brand.innerHTML = `${BRAND_MARK}<span>ClinicCare</span>`;

  const params = new URLSearchParams(location.search);
  const next = params.get('next');
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : null;

  // Already logged in? Go straight to the dashboard.
  const me = await CC.currentUser();
  if (me) {
    location.replace(safeNext || me.dashboard);
    return;
  }

  const form = document.getElementById('login-form');
  const noticeEl = document.getElementById('notice');
  if (params.get('registered')) notice(noticeEl, 'success', 'Account created. Please log in.');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearNotice(noticeEl);
    clearFieldErrors(form);
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const { redirect } = await api('/auth/login', {
        method: 'POST',
        body: { identifier: form.identifier.value, password: form.password.value },
      });
      location.href = safeNext || redirect;
    } catch (err) {
      notice(noticeEl, 'error', err.message);
      showFieldErrors(form, err.fields);
      form.password.value = '';
      btn.disabled = false;
    }
  });

  // Demo accounts for testing and the sprint review.
  const DEMO = [
    ['Clinic admin', 'admin@cliniccare.vn', 'Admin@123'],
    ['Receptionist', 'reception@cliniccare.vn', 'Reception@123'],
    ['Doctor', 'an.nguyen@cliniccare.vn', 'Doctor@123'],
    ['Patient', 'patient@cliniccare.vn', 'Patient@123'],
  ];
  const demoEl = document.getElementById('demo-accounts');
  demoEl.innerHTML = DEMO.map(
    ([role, login, pw], i) =>
      `<tr><td>${esc(role)}</td><td><button type="button" data-i="${i}">${esc(login)}</button></td><td>${esc(pw)}</td></tr>`,
  ).join('');
  demoEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const [, login, pw] = DEMO[Number(btn.dataset.i)];
    form.identifier.value = login;
    form.password.value = pw;
    form.querySelector('button[type=submit]').focus();
  });
})();
