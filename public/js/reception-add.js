/* S2.1 Register walk-in and phone-in patients */
'use strict';

(async () => {
  const { api, notice, clearNotice, showFieldErrors, clearFieldErrors, formData, todayYmd } = CC;
  await CC.shell('/reception/add-patient.html');

  const form = document.getElementById('patient-form');
  const noticeEl = document.getElementById('notice');
  form.dob.max = todayYmd();
  form.fullName.focus();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearNotice(noticeEl);
    clearFieldErrors(form);
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const { patient } = await api('/patients', { method: 'POST', body: formData(form) });
      location.href = `/reception/patient.html?id=${patient.id}&created=1`;
    } catch (err) {
      notice(noticeEl, 'error', err.message);
      showFieldErrors(form, err.fields);
      btn.disabled = false;
    }
  });
})();
