/* S6.2 View top doctors and peak appointment hours (Clinic Performance dashboard) */
'use strict';

(async () => {
  const { api, esc, todayYmd, notice, clearNotice } = CC;
  await CC.shell('/admin/performance.html');

  const monthInput = document.getElementById('month');
  const noticeEl = document.getElementById('notice');
  const nf = new Intl.NumberFormat('en-US');
  const thisMonth = todayYmd().slice(0, 7);
  monthInput.value = new URLSearchParams(location.search).get('month') || thisMonth;
  monthInput.max = thisMonth.slice(0, 4) + '-12';

  const hourRange = (label) => `${label}–${String(Number(label.slice(0, 2)) + 1).padStart(2, '0')}:00`;

  async function load() {
    clearNotice(noticeEl);
    let data;
    try {
      data = await api(`/reports/performance?month=${monthInput.value || thisMonth}`);
    } catch (err) {
      notice(noticeEl, 'error', err.message);
      return;
    }
    history.replaceState(null, '', `?month=${data.month}`);
    const monthName = new Date(`${data.month}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    const s = data.summary;
    document.getElementById('summary').innerHTML = [
      [nf.format(s.bookings), `Bookings in ${monthName}`],
      [nf.format(s.completed), 'Completed visits'],
      [nf.format(s.patients), 'Patients seen or booked'],
      [`${s.cancellationRate}%`, 'Cancellation rate'],
    ]
      .map(([v, l]) => `<div class="stat"><div class="value">${esc(v)}</div><div class="label">${esc(l)}</div></div>`)
      .join('');

    // Ranked doctors (single series, so no legend).
    const docEl = document.getElementById('doctors-chart');
    if (data.topDoctors.some((d) => d.consultations > 0)) {
      Charts.hBars(docEl, {
        rows: data.topDoctors.map((d) => ({ label: `${d.rank}. Dr. ${d.fullName}`, values: [d.consultations] })),
        series: [{ name: 'Consultations' }],
        labelWidth: 190,
      });
    } else {
      docEl.innerHTML = '<p class="empty">No completed visits this month yet.</p>';
    }
    document.getElementById('doctors-table').innerHTML = data.topDoctors
      .map(
        (d) => `<tr>
          <td class="rank">${d.rank}</td>
          <td>Dr. ${esc(d.fullName)}<div class="small muted">${esc(d.specialtyName)}</div></td>
          <td class="right num"><strong>${nf.format(d.consultations)}</strong></td>
          <td class="right num">${nf.format(d.bookings)}</td>
          <td class="right num">${nf.format(d.cancelled)}</td>
        </tr>`,
      )
      .join('');

    // Bookings per hour, peaks labelled on the cap.
    const peakIdx = new Set(data.peakHours.map((p) => data.hours.findIndex((h) => h.hour === p.hour)));
    const hoursEl = document.getElementById('hours-chart');
    Charts.columns(hoursEl, {
      data: data.hours.map((h) => ({ label: h.label, short: h.label.slice(0, 2), value: h.bookings, tooltip: hourRange(h.label) })),
      labelled: peakIdx,
      seriesName: 'bookings',
    });
    const active = s.bookings - s.cancelled;
    document.getElementById('peak-sub').textContent = data.peakHours.length
      ? `Busiest: ${data.peakHours.map((p) => hourRange(p.label)).join(', ')}. Cancelled bookings are not counted.`
      : 'No bookings this month.';
    document.getElementById('peak-table').innerHTML = data.peakHours.length
      ? data.peakHours
          .map(
            (p) => `<tr><td class="num">${esc(hourRange(p.label))}</td><td class="right num"><strong>${nf.format(p.bookings)}</strong></td>
              <td class="right num">${active ? Math.round((p.bookings / active) * 100) : 0}%</td></tr>`,
          )
          .join('')
      : '<tr><td colspan="3" class="empty">No bookings this month.</td></tr>';
  }

  monthInput.addEventListener('change', load);
  document.getElementById('this-month').addEventListener('click', () => {
    monthInput.value = thisMonth;
    load();
  });
  document.getElementById('month-form').addEventListener('submit', (e) => {
    e.preventDefault();
    load();
  });
  load();
  window.addEventListener('resize', CC.debounce(load, 300));
})();
