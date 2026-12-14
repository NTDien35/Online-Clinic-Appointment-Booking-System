/* S2.4 Deactivate duplicate or invalid user accounts */
'use strict';

(async () => {
  const { api, esc, ROLE, fmtDateTime, confirmDialog, notice, clearNotice, debounce } = CC;
  const me = await CC.shell('/admin/users.html');

  const els = {
    role: document.getElementById('role'),
    status: document.getElementById('status'),
    q: document.getElementById('q'),
    rows: document.getElementById('rows'),
    counts: document.getElementById('counts'),
    notice: document.getElementById('notice'),
  };
  let list = [];

  async function load() {
    const qs = new URLSearchParams();
    if (els.role.value) qs.set('role', els.role.value);
    if (els.status.value) qs.set('status', els.status.value);
    if (els.q.value.trim()) qs.set('q', els.q.value.trim());
    const data = await api(`/users?${qs}`);
    list = data.users;
    els.counts.innerHTML = `<span class="pill"><strong class="num">${data.total}</strong> shown</span>
      <span class="pill"><strong class="num">${data.counts.active}</strong> active</span>
      <span class="pill"><strong class="num">${data.counts.inactive}</strong> inactive</span>`;
    els.rows.innerHTML = list.length
      ? list
          .map((u) => {
            const isMe = u.id === me.id;
            let action = '';
            if (u.status === 'active' && !isMe) {
              action = `<button class="btn secondary small" data-act="deactivate" data-id="${u.id}">Deactivate Account</button>`;
            } else if (u.status === 'inactive') {
              action = `<button class="btn secondary small" data-act="reactivate" data-id="${u.id}">Reactivate</button>`;
            }
            const status =
              u.status === 'active'
                ? '<span class="badge completed">Active</span>'
                : `<span class="badge inactive">Inactive</span>${u.deactivatedAt ? `<div class="small muted">since ${esc(fmtDateTime(u.deactivatedAt))}</div>` : ''}`;
            return `<tr class="${u.status === 'inactive' ? 'archived' : ''}">
              <td><strong>${esc(u.fullName)}</strong>${u.possibleDuplicate ? '<span class="dup-flag">Possible duplicate</span>' : ''}
                  ${u.patientCode ? `<div class="small muted num">${esc(u.patientCode)}</div>` : ''}${isMe ? '<div class="small muted">This is you</div>' : ''}</td>
              <td>${esc(ROLE[u.role])}</td>
              <td><div>${esc(u.email || '')}</div><div class="small muted num">${esc(u.phone || '')}</div></td>
              <td class="right num">${u.upcomingAppointments}</td>
              <td>${status}</td>
              <td><div class="actions">${action}</div></td>
            </tr>`;
          })
          .join('')
      : '<tr><td colspan="6" class="empty">No accounts match these filters.</td></tr>';
  }

  els.rows.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const u = list.find((x) => x.id === Number(btn.dataset.id));
    clearNotice(els.notice);
    try {
      if (btn.dataset.act === 'deactivate') {
        const ok = await confirmDialog({
          title: `Deactivate ${u.fullName}?`,
          body: `The account status changes to Inactive. ${u.fullName} can no longer log in and any open session ends now. Patient records and visit history are kept.`,
          confirmLabel: 'Deactivate Account',
          cancelLabel: 'Keep it active',
          danger: true,
        });
        if (ok === null) return;
        await api(`/users/${u.id}/deactivate`, { method: 'POST' });
        notice(els.notice, 'success', `${u.fullName}’s account is now Inactive. Login access is revoked.`);
      } else {
        await api(`/users/${u.id}/reactivate`, { method: 'POST' });
        notice(els.notice, 'success', `${u.fullName}’s account is active again and can log in.`);
      }
    } catch (err) {
      notice(els.notice, 'error', err.message);
    }
    load();
  });

  for (const el of [els.role, els.status]) el.addEventListener('change', load);
  els.q.addEventListener('input', debounce(load, 250));
  document.getElementById('filters').addEventListener('submit', (e) => {
    e.preventDefault();
    load();
  });
  load();
})();
