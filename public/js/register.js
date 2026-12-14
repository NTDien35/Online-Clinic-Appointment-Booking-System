/* S5.1 Patient self-registration */
'use strict';

(async () => {
  const { api, notice, clearNotice, showFieldErrors, clearFieldErrors, formData, BRAND_MARK, todayYmd } = CC;
  document.getElementById('brand').innerHTML = `${BRAND_MARK}<span>ClinicCare</span>`;

  const me = await CC.currentUser();
  if (me) {
    location.replace(me.dashboard);
    return;
  }

  const form = document.getElementById('register-form');
  const noticeEl = document.getElementById('notice');
  form.dob.max = todayYmd();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearNotice(noticeEl);
    clearFieldErrors(form);
    const data = formData(form);
    if (data.password !== data.confirmPassword) {
      showFieldErrors(form, { confirmPassword: 'Passwords do not match.' });
      return;
    }
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const { redirect } = await api('/auth/register', { method: 'POST', body: data });
      location.href = redirect;
    } catch (err) {
      notice(noticeEl, 'error', err.message);
      showFieldErrors(form, err.fields);
      btn.disabled = false;
    }
  });
})();
