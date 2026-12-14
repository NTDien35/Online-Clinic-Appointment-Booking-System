/* S5.3 Email delivery log: sent / waiting / failed, preview and retry */
'use strict';

(async () => {
  const { api, esc, fmtDateTime, notice } = CC;
  await CC.shell('/admin/emails.html');

  const statusSel = document.getElementById('status');
  const rowsEl = document.getElementById('rows');
  const noticeEl = document.getElementById('notice');
  const KIND = { confirmation: 'Booking confirmed', rescheduled: 'Rescheduled', cancelled: 'Cancelled', reminder: '24-hour reminder' };
  const STATUS = {
    sent: '<span class="badge completed">Sent</span>',
    queued: '<span class="badge checked_in">Waiting</span>',
    failed: '<span class="badge failed-badge">Failed</span>',
  };

  async function load() {
    const data = await api(`/emails${statusSel.value ? `?status=${statusSel.value}` : ''}`);
    const t = document.getElementById('transport');
    if (data.transport === 'outbox') {
      t.textContent =
        'No mail server is set up, so emails are saved as files in the data/outbox folder instead of being sent. Add your SMTP settings to the .env file to send real emails.';
      t.classList.remove('hidden');
    }
    document.getElementById('counts').innerHTML = `
      <span class="pill"><strong class="num">${data.counts.sent}</strong> sent</span>
      <span class="pill"><strong class="num">${data.counts.queued}</strong> waiting</span>
      <span class="pill"><strong class="num">${data.counts.failed}</strong> failed</span>`;
    rowsEl.innerHTML = data.emails.length
      ? data.emails
          .map(
            (m) => `<tr class="${m.status === 'failed' ? 'mail-status-failed' : ''}">
              <td class="small num">${esc(fmtDateTime(m.createdAt))}</td>
              <td>${esc(m.to)}</td>
              <td><strong>${esc(KIND[m.kind])}</strong><div class="small muted">${esc(m.subject)}</div>
                ${m.lastError ? `<div class="err">${esc(m.lastError)}</div>` : ''}</td>
              <td class="num">${esc(m.appointmentCode || '')}</td>
              <td>${STATUS[m.status]}</td>
              <td class="right num">${m.attempts}</td>
              <td class="right">
                <a href="/api/emails/${m.id}/preview" target="_blank" rel="noopener">Preview</a>
                ${m.status === 'failed' ? `<button class="btn secondary small" data-retry="${m.id}">Retry</button>` : ''}
              </td>
            </tr>`,
          )
          .join('')
      : '<tr><td colspan="7" class="empty">No emails yet. They appear here when patients book, change or cancel appointments.</td></tr>';
  }

  rowsEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-retry]');
    if (!btn) return;
    btn.disabled = true;
    try {
      await api(`/emails/${btn.dataset.retry}/retry`, { method: 'POST' });
      notice(noticeEl, 'success', 'Email put back in the queue.');
      setTimeout(load, 800);
    } catch (err) {
      notice(noticeEl, 'error', err.message);
    }
  });
  statusSel.addEventListener('change', load);
  document.getElementById('filters').addEventListener('submit', (e) => e.preventDefault());
  load();
  setInterval(() => !document.hidden && load(), 30000);
})();
