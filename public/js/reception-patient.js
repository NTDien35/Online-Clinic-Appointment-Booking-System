/* Patient record: S2.2 view + history, S2.3 update contact information and medical notes */
'use strict';

(async () => {
  const { api, esc, fmtDate, fmtDateTime, GENDER, SOURCE, notice, clearNotice, showFieldErrors, clearFieldErrors, formData, statusBadge } = CC;
  await CC.shell('/reception/patients.html');

  const params = new URLSearchParams(location.search);
  const id = Number(params.get('id'));
  const noticeEl = document.getElementById('notice');
  const form = document.getElementById('edit-form');
  let patient;

  try {
    ({ patient } = await api(`/patients/${id}`));
  } catch (err) {
    notice(noticeEl, 'error', err.status === 404 ? 'This patient record could not be found.' : err.message);
    return;
  }

  if (params.get('created')) {
    notice(noticeEl, 'success', `Profile created. ${patient.code} can now be selected for booking.`);
    history.replaceState(null, '', `?id=${patient.id}`);
  }

  const set = (elId, text) => (document.getElementById(elId).textContent = text);

  function render() {
    document.title = `${patient.fullName} – ClinicCare`;
    set('p-code', patient.code);
    set('p-name', patient.fullName);
    set('p-summary', `${patient.phone}${patient.allergies ? `. Allergies: ${patient.allergies}` : ''}`);
    set('p-dob', `${fmtDate(patient.dob)} (age ${patient.age})`);
    set('p-gender', GENDER[patient.gender]);
    set('p-source', SOURCE[patient.source]);
    set('p-account', patient.hasAccount ? 'Yes, the patient can log in' : 'No');
    set('p-created', fmtDateTime(patient.createdAt));
    set('p-updated', patient.updatedAt ? fmtDateTime(patient.updatedAt) : 'Never');
    for (const [name, value] of [
      ['phone', patient.phone],
      ['email', patient.email],
      ['address', patient.address],
      ['allergies', patient.allergies],
      ['medicalNotes', patient.medicalNotes],
    ]) {
      form[name].value = value || '';
      form[name].defaultValue = value || '';
    }
    document.getElementById('book-link').href = `/reception/book.html?patient=${patient.id}`;
  }
  render();
  document.getElementById('profile').classList.remove('hidden');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearNotice(noticeEl);
    clearFieldErrors(form);
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      ({ patient } = await api(`/patients/${patient.id}`, { method: 'PUT', body: formData(form) }));
      render();
      notice(noticeEl, 'success', 'Changes saved.');
    } catch (err) {
      notice(noticeEl, 'error', err.message);
      showFieldErrors(form, err.fields);
    } finally {
      btn.disabled = false;
    }
  });
  form.addEventListener('reset', () => clearFieldErrors(form));

  const { appointments } = await api(`/patients/${patient.id}/appointments`);
  document.getElementById('history').innerHTML = appointments.length
    ? appointments
        .map(
          (a) => `<tr>
            <td class="num">${esc(fmtDate(a.date))}</td>
            <td class="num">${esc(a.start)}–${esc(a.end)}</td>
            <td>Dr. ${esc(a.doctor.fullName)}<div class="small muted">${esc(a.doctor.specialtyName)}</div></td>
            <td class="small">${esc(a.symptoms || '')}${a.consultationNotes ? `<div class="muted">Doctor: ${esc(a.consultationNotes)}</div>` : ''}</td>
            <td>${statusBadge(a.status)}</td>
          </tr>`,
        )
        .join('')
    : '<tr><td colspan="5" class="empty">No appointments yet.</td></tr>';
})();
