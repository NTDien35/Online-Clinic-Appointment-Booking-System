/* ClinicCare — helpers shared by every page */
'use strict';

const CC = (() => {
  // ---------- API ----------
  async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch(`/api${path}`, {
      method,
      headers: body !== undefined || method !== 'GET' ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : method !== 'GET' ? '{}' : undefined,
      credentials: 'same-origin',
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status}).`);
      err.status = res.status;
      err.fields = data.fields || {};
      throw err;
    }
    return data;
  }

  // ---------- Formatting ----------
  const esc = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 });
  const fmtVND = (n) => vnd.format(n);

  const parseYmd = (ymd) => {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(y, m - 1, d);
  };
  const fmtDate = (ymd) => parseYmd(ymd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const fmtDayShort = (ymd) => parseYmd(ymd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  /** SQLite datetime('now') values are UTC: "2026-12-05 03:12:00". */
  const fmtDateTime = (utc) =>
    utc ? new Date(utc.replace(' ', 'T') + 'Z').toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const todayYmd = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const GENDER = { male: 'Male', female: 'Female', other: 'Other' };
  const SOURCE = { 'walk-in': 'Walk-in', 'phone-in': 'Phone-in', online: 'Online' };
  const ROLE = { admin: 'Clinic admin', receptionist: 'Receptionist', doctor: 'Doctor', patient: 'Patient' };

  const initials = (name) => {
    const parts = String(name).trim().split(/\s+/);
    return ((parts.length > 1 ? parts[parts.length - 2][0] : '') + parts[parts.length - 1][0]).toUpperCase();
  };

  const debounce = (fn, ms) => {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  };

  // ---------- Notices & form errors ----------
  function notice(el, type, message) {
    if (!el) return;
    el.className = `notice ${type}`;
    el.textContent = message;
    el.classList.remove('hidden');
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  }
  const clearNotice = (el) => el && el.classList.add('hidden');

  function clearFieldErrors(form) {
    form.querySelectorAll('.field.invalid').forEach((f) => f.classList.remove('invalid'));
    form.querySelectorAll('.field .error').forEach((e) => e.remove());
    form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
  }

  /** Shows `err.fields` next to matching inputs; returns true if any were shown. */
  function showFieldErrors(form, fields = {}) {
    clearFieldErrors(form);
    let first = null;
    for (const [name, message] of Object.entries(fields)) {
      const input = form.querySelector(`[name="${CSS.escape(name)}"]`);
      const field = input?.closest('.field');
      if (!field) continue;
      field.classList.add('invalid');
      input.setAttribute('aria-invalid', 'true');
      const p = document.createElement('p');
      p.className = 'error';
      p.textContent = message;
      field.appendChild(p);
      first = first || input;
    }
    if (first) first.focus();
    return Boolean(first);
  }

  const formData = (form) => Object.fromEntries(new FormData(form).entries());

  // ---------- Session & layout ----------
  const BRAND_MARK = `<svg class="brand-mark" viewBox="0 0 26 26" aria-hidden="true">
      <rect x="1" y="3" width="24" height="22" rx="5" fill="#0b6b5d"/>
      <rect x="1" y="3" width="24" height="6" rx="3" fill="#6fd0bb"/>
      <rect x="6" y="0.5" width="2.5" height="6" rx="1.25" fill="#17262f" stroke="#fff" stroke-width="0.8"/>
      <rect x="17.5" y="0.5" width="2.5" height="6" rx="1.25" fill="#17262f" stroke="#fff" stroke-width="0.8"/>
      <path d="M11.4 11.5h3.2v3.2h3.2v3.2h-3.2v3.2h-3.2v-3.2H8.2v-3.2h3.2z" fill="#fff"/>
    </svg>`;

  const NAV = {
    admin: [
      ['/admin/', 'Dashboard'],
      ['/reception/', 'Today’s appointments'],
      ['/reception/patients.html', 'Patient directory'],
      ['/admin/services.html', 'Medical services'],
      ['/admin/schedules.html', 'Doctor schedules'],
      ['/admin/records.html', 'Service & schedule records'],
      ['/admin/users.html', 'User accounts'],
      ['/admin/reports.html', 'Appointments by specialty'],
      ['/admin/performance.html', 'Clinic performance'],
      ['/admin/emails.html', 'Email log'],
      ['/', 'Booking portal'],
    ],
    receptionist: [
      ['/reception/', 'Today’s appointments'],
      ['/reception/book.html', 'Book appointment'],
      ['/reception/patients.html', 'Patient directory'],
      ['/reception/add-patient.html', 'Add patient'],
      ['/', 'Booking portal'],
    ],
    doctor: [
      ['/doctor/', 'My schedule'],
      ['/', 'Booking portal'],
    ],
    patient: [
      ['/patient/', 'My appointments'],
      ['/find.html', 'Find a doctor'],
      ['/#services', 'Services'],
    ],
  };

  async function currentUser() {
    try {
      return (await api('/auth/me')).user || null;
    } catch {
      return null;
    }
  }

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    location.href = '/login.html';
  }

  /** Renders the staff/patient sidebar into #sidebar. Returns the logged-in user. */
  async function shell(activeHref) {
    const user = await currentUser();
    if (!user) {
      location.href = `/login.html?next=${encodeURIComponent(location.pathname + location.search)}`;
      return new Promise(() => {}); // stop the page script
    }
    const side = document.getElementById('sidebar');
    side.innerHTML = `
      <a class="brand" href="${user.dashboard}">${BRAND_MARK}<span>ClinicCare</span></a>
      <div class="role">${esc(ROLE[user.role])}</div>
      <nav class="side-nav" aria-label="Main">
        ${NAV[user.role]
          .map(([href, label]) => `<a href="${href}"${href === activeHref ? ' aria-current="page"' : ''}>${esc(label)}</a>`)
          .join('')}
      </nav>
      <div class="side-foot">
        <div class="who">${esc(user.fullName)}</div>
        <button type="button" id="logout-btn">Log out</button>
      </div>`;
    document.getElementById('logout-btn').addEventListener('click', logout);
    return user;
  }

  /** Top bar for public pages; shows "My dashboard" when logged in. */
  async function topbar() {
    const el = document.getElementById('topbar');
    const user = await currentUser();
    el.innerHTML = `
      <div class="topbar-inner">
        <a class="brand" href="/">${BRAND_MARK}<span>ClinicCare</span></a>
        <nav aria-label="Main"><a href="/find.html">Find a doctor</a><a href="/#doctors">Doctors</a><a href="/#services">Services</a></nav>
        <span class="spacer"></span>
        ${
          user
            ? `<span class="muted small topbar-name">${esc(user.fullName)}</span><a class="btn secondary" href="${user.dashboard}">My dashboard</a>`
            : `<a href="/login.html">Log in</a><a class="btn" href="/register.html">Create account</a>`
        }
      </div>`;
    return user;
  }

  // ---------- Slot board ----------
  /**
   * Week of time slots. With `selectable`, free slots are buttons carrying data-date / data-start;
   * `selected` = { date, start } highlights the chosen one.
   */
  function slotBoard(calendar, { selectable = false, selected = null } = {}) {
    const today = todayYmd();
    const slotHtml = (day, s) => {
      const label = `${s.start}–${s.end}`;
      if (s.status === 'booked') {
        return `<span class="slot booked" title="${esc(label)} booked"><span class="sr-only">${esc(s.start)} booked</span><span aria-hidden="true">${esc(s.start)}</span></span>`;
      }
      if (!selectable) return `<span class="slot" title="${esc(label)} available">${esc(s.start)}</span>`;
      const isSel = selected && selected.date === day.date && selected.start === s.start;
      return `<button type="button" class="slot pick${isSel ? ' selected' : ''}" data-date="${esc(day.date)}" data-start="${esc(s.start)}"
        aria-pressed="${isSel}" aria-label="${esc(day.weekdayName)} ${esc(fmtDayShort(day.date))}, ${esc(label)}">${esc(s.start)}</button>`;
    };
    return `<div class="slot-board">
      ${calendar
        .map(
          (day) => `
        <section class="day-col${day.date === today ? ' today' : ''}" aria-label="${esc(day.weekdayName)} ${esc(fmtDayShort(day.date))}">
          <header><strong>${day.date === today ? 'Today' : esc(day.weekdayName.slice(0, 3))}</strong><span>${esc(fmtDayShort(day.date))}</span></header>
          ${
            !day.working
              ? '<p class="off">Not working</p>'
              : day.slots.length === 0
                ? '<p class="off">No more slots today</p>'
                : `<div class="slots">${day.slots.map((s) => slotHtml(day, s)).join('')}</div>`
          }
        </section>`,
        )
        .join('')}
    </div>`;
  }

  const STATUS = {
    confirmed: 'Confirmed',
    checked_in: 'Checked-In',
    completed: 'Completed',
    cancelled: 'Cancelled',
  };
  const statusBadge = (status) => `<span class="badge ${esc(status)}">${esc(STATUS[status] || status)}</span>`;

  /**
   * Small modal built on <dialog>. Resolves with the text entered (or '' when there is no field),
   * or null when the person closes it without confirming.
   */
  function confirmDialog({ title, body = '', confirmLabel, cancelLabel = 'Go back', field = null, danger = false }) {
    return new Promise((resolve) => {
      const dlg = document.createElement('dialog');
      dlg.className = 'dialog';
      dlg.innerHTML = `
        <form method="dialog" class="stack">
          <h2></h2>
          <p class="muted dialog-body"></p>
          ${field ? `<div class="field"><label for="dlg-field"></label><textarea id="dlg-field" maxlength="${field.maxLength || 500}"></textarea></div>` : ''}
          <div class="row">
            <button class="btn${danger ? ' danger' : ''}" value="ok" type="submit"></button>
            <button class="btn secondary" value="cancel" type="submit"></button>
          </div>
        </form>`;
      dlg.querySelector('h2').textContent = title;
      dlg.querySelector('.dialog-body').textContent = body;
      if (field) {
        dlg.querySelector('label').textContent = field.label;
        dlg.querySelector('textarea').placeholder = field.placeholder || '';
      }
      const [ok, cancel] = dlg.querySelectorAll('button');
      ok.textContent = confirmLabel;
      cancel.textContent = cancelLabel;
      document.body.appendChild(dlg);
      dlg.addEventListener('close', () => {
        const value = dlg.returnValue === 'ok' ? (field ? dlg.querySelector('textarea').value : '') : null;
        dlg.remove();
        resolve(value);
      });
      dlg.showModal();
      (field ? dlg.querySelector('textarea') : cancel).focus();
    });
  }

  const addDaysYmd = (ymd, n) => {
    const d = parseYmd(ymd);
    d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const fmtLongDate = (ymd) =>
    parseYmd(ymd).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const fmtShortDay = (ymd) => parseYmd(ymd).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

  /** Earliest available slot in a calendar, or null. */
  function firstFreeSlot(calendar) {
    for (const day of calendar) {
      const slot = day.slots.find((s) => s.status === 'available');
      if (slot) return { date: day.date, weekdayName: day.weekdayName, ...slot };
    }
    return null;
  }

  return {
    api, esc, fmtVND, fmtDate, fmtDayShort, fmtDateTime, todayYmd, GENDER, SOURCE, ROLE,
    initials, debounce, notice, clearNotice, showFieldErrors, clearFieldErrors, formData,
    currentUser, logout, shell, topbar, slotBoard, firstFreeSlot, BRAND_MARK,
    STATUS, statusBadge, confirmDialog, addDaysYmd, fmtLongDate, fmtShortDay,
  };
})();
