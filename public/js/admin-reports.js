/* S6.1 Report appointment totals by medical specialty */
'use strict';

(async () => {
  const { api, esc, todayYmd, addDaysYmd, fmtDate, notice, clearNotice, showFieldErrors, clearFieldErrors } = CC;
  await CC.shell('/admin/reports.html');

  const form = document.getElementById('range');
  const noticeEl = document.getElementById('notice');
  const nf = new Intl.NumberFormat('en-US');
  const today = todayYmd();

  function setPreset(p) {
    const [y, m] = today.split('-').map(Number);
    const pad = (n) => String(n).padStart(2, '0');
    const lastDay = (yy, mm) => new Date(yy, mm, 0).getDate();
    if (p === 'month') {
      form.from.value = `${y}-${pad(m)}-01`;
      form.to.value = `${y}-${pad(m)}-${pad(lastDay(y, m))}`;
    } else if (p === 'last-month') {
      const ly = m === 1 ? y - 1 : y;
      const lm = m === 1 ? 12 : m - 1;
      form.from.value = `${ly}-${pad(lm)}-01`;
      form.to.value = `${ly}-${pad(lm)}-${pad(lastDay(ly, lm))}`;
    } else {
      form.from.value = addDaysYmd(today, -Number(p) + 1);
      form.to.value = today;
    }
  }

  async function generate() {
    clearNotice(noticeEl);
    clearFieldErrors(form);
    let data;
    try {
      data = await api(`/reports/specialty?from=${form.from.value}&to=${form.to.value}`);
    } catch (err) {
      notice(noticeEl, 'error', err.message);
      showFieldErrors(form, err.fields);
      return;
    }
    const t = data.totals;
    const rate = t.total ? Math.round((t.cancelled / t.total) * 1000) / 10 : 0;
    document.getElementById('totals').innerHTML = [
      [nf.format(t.total), 'Total bookings'],
      [nf.format(t.completed), 'Completed'],
      [nf.format(t.cancelled), 'Cancelled'],
      [`${rate}%`, 'Cancellation rate'],
    ]
      .map(([v, l]) => `<div class="stat"><div class="value">${esc(v)}</div><div class="label">${esc(l)}</div></div>`)
      .join('');

    document.getElementById('result').classList.remove('hidden'); // visible first, so the chart measures its real width
    document.getElementById('chart-sub').textContent = `${fmtDate(data.from)} to ${fmtDate(data.to)}. Busiest specialty first.`;
    const withData = data.rows.filter((r) => r.total > 0);
    const chartEl = document.getElementById('chart');
    if (withData.length) {
      Charts.hBars(chartEl, {
        rows: withData.map((r) => ({ label: r.specialtyName, values: [r.completed, r.cancelled, r.open] })),
        series: [{ name: 'Completed' }, { name: 'Cancelled' }, { name: 'Upcoming' }],
      });
    } else {
      chartEl.innerHTML = '<p class="empty">No bookings in this period.</p>';
    }

    document.getElementById('table').innerHTML = data.rows
      .map(
        (r) => `<tr>
          <td>${esc(r.specialtyName)}</td>
          <td class="right num"><strong>${nf.format(r.total)}</strong></td>
          <td class="right num">${nf.format(r.completed)}</td>
          <td class="right num">${nf.format(r.cancelled)}</td>
          <td class="right num">${nf.format(r.open)}</td>
          <td class="right num">${r.total ? `${r.cancellationRate}%` : '–'}</td>
        </tr>`,
      )
      .join('');
    document.getElementById('table-total').innerHTML = `<tr>
      <th>All specialties</th><th class="right num">${nf.format(t.total)}</th><th class="right num">${nf.format(t.completed)}</th>
      <th class="right num">${nf.format(t.cancelled)}</th><th class="right num">${nf.format(t.open)}</th><th class="right num">${t.total ? `${rate}%` : '–'}</th>
    </tr>`;
    history.replaceState(null, '', `?from=${data.from}&to=${data.to}`);
  }

  document.querySelectorAll('[data-preset]').forEach((b) =>
    b.addEventListener('click', () => {
      setPreset(b.dataset.preset);
      generate();
    }),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    generate();
  });

  const params = new URLSearchParams(location.search);
  if (params.get('from') && params.get('to')) {
    form.from.value = params.get('from');
    form.to.value = params.get('to');
  } else {
    setPreset('90');
  }
  generate();
  window.addEventListener('resize', CC.debounce(generate, 300));
})();
