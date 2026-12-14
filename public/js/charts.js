/* Small SVG chart helpers for the reports (S6.1, S6.2). No external libraries.
   Colours: validated 3-slot categorical palette (blue, orange, aqua); text always uses text colours. */
'use strict';

const Charts = (() => {
  const SERIES = ['#257de0', '#f47230', '#00b894'];
  const esc = (v) => CC.esc(v);
  const nf = new Intl.NumberFormat('en-US');

  /** Clean axis maximum and tick step (1, 2, 5 × 10^n). */
  function niceScale(max, ticks = 4) {
    if (max <= 0) return { max: ticks, step: 1 };
    const raw = max / ticks;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    return { max: Math.ceil(max / step) * step, step };
  }

  /** Rectangle with a 4px rounded data-end on the right (bars) or top (columns), square at the baseline. */
  function roundedEnd(x, y, w, h, dir) {
    const r = Math.min(4, dir === 'right' ? w : h, dir === 'right' ? h / 2 : w / 2);
    if (r <= 0) return `M${x},${y}h${w}v${h}h${-w}z`;
    return dir === 'right'
      ? `M${x},${y}h${w - r}q${r},0 ${r},${r}v${h - 2 * r}q0,${r} ${-r},${r}h${-(w - r)}z`
      : `M${x},${y + h}v${-(h - r)}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${h - r}z`;
  }

  function attachTooltip(container) {
    const tip = document.createElement('div');
    tip.className = 'chart-tip hidden';
    tip.setAttribute('role', 'status');
    container.appendChild(tip);
    const show = (mark, evt) => {
      tip.innerHTML = '';
      const strong = document.createElement('strong');
      strong.textContent = mark.dataset.value;
      const line1 = document.createElement('div');
      if (mark.dataset.color) {
        const key = document.createElement('span');
        key.className = 'key';
        key.style.background = mark.dataset.color;
        line1.appendChild(key);
      }
      line1.append(strong, document.createTextNode(` ${mark.dataset.series || ''}`));
      const line2 = document.createElement('div');
      line2.textContent = mark.dataset.label;
      tip.append(line1, line2);
      const box = container.getBoundingClientRect();
      let x;
      let y;
      if (evt && evt.clientX) {
        x = evt.clientX - box.left;
        y = evt.clientY - box.top;
      } else {
        const r = mark.getBoundingClientRect();
        x = r.left + r.width / 2 - box.left;
        y = r.top - box.top;
      }
      tip.style.left = `${Math.max(60, Math.min(box.width - 60, x))}px`;
      tip.style.top = `${y}px`;
      tip.classList.remove('hidden');
    };
    const hide = () => tip.classList.add('hidden');
    container.addEventListener('pointermove', (e) => {
      const mark = e.target.closest('.mark');
      if (mark) show(mark, e);
      else hide();
    });
    container.addEventListener('pointerleave', hide);
    container.addEventListener('focusin', (e) => {
      const mark = e.target.closest('.mark');
      if (mark) show(mark);
    });
    container.addEventListener('focusout', hide);
  }

  /**
   * Horizontal (stacked) bars, one row per category.
   * rows: [{ label, values: [n, ...] }], series: [{ name }] — one entry per stacked segment.
   */
  function hBars(container, { rows, series, labelWidth = 170, valueSuffix = '' }) {
    const width = Math.max(container.clientWidth || 640, 360);
    const rowH = 34;
    const barH = 20;
    const top = 6;
    const valueW = 56;
    const plotW = width - labelWidth - valueW;
    const totals = rows.map((r) => r.values.reduce((a, b) => a + b, 0));
    const { max } = niceScale(Math.max(1, ...totals));
    const scale = (v) => (v / max) * plotW;
    const height = top + rows.length * rowH + 4;

    let svg = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(container.dataset.title || 'Bar chart')}">`;
    rows.forEach((row, i) => {
      const y = top + i * rowH;
      const barY = y + (rowH - barH) / 2;
      svg += `<text class="label" x="${labelWidth - 12}" y="${y + rowH / 2 + 4}" text-anchor="end">${esc(row.label)}</text>`;
      svg += `<line class="baseline" x1="${labelWidth}" x2="${labelWidth}" y1="${y + 4}" y2="${y + rowH - 4}"></line>`;
      let x = labelWidth;
      const lastIdx = row.values.reduce((last, v, k) => (v > 0 ? k : last), -1);
      row.values.forEach((v, k) => {
        if (v <= 0) return;
        const w = Math.max(scale(v) - (k < lastIdx ? 2 : 0), 1.5); // 2px surface gap between segments
        const d = k === lastIdx ? roundedEnd(x, barY, w, barH, 'right') : `M${x},${barY}h${w}v${barH}h${-w}z`;
        svg += `<path class="mark" tabindex="0" d="${d}" fill="${SERIES[k]}" data-color="${SERIES[k]}"
          data-value="${nf.format(v)}${valueSuffix}" data-series="${esc(series[k].name.toLowerCase())}" data-label="${esc(row.label)}"
          aria-label="${esc(row.label)}: ${nf.format(v)} ${esc(series[k].name.toLowerCase())}"></path>`;
        x += scale(v);
      });
      svg += `<text class="value" x="${labelWidth + scale(totals[i]) + 8}" y="${y + rowH / 2 + 4}">${nf.format(totals[i])}${esc(valueSuffix)}</text>`;
    });
    svg += '</svg>';
    container.innerHTML = svg;
    attachTooltip(container);
  }

  /**
   * Vertical columns for one series (e.g. bookings per hour). `labelled` = indexes whose value is
   * printed on the cap (the peaks); every value is in the tooltip and the table.
   */
  function columns(container, { data, labelled = new Set(), seriesName = 'bookings' }) {
    const width = Math.max(container.clientWidth || 640, 320);
    const height = 220;
    const left = 34;
    const bottom = 26;
    const top = 18;
    const plotW = width - left - 8;
    const plotH = height - top - bottom;
    const { max, step } = niceScale(Math.max(1, ...data.map((d) => d.value)));
    const band = plotW / data.length;
    const barW = Math.min(24, band * 0.6);
    const y = (v) => top + plotH - (v / max) * plotH;

    let svg = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(container.dataset.title || 'Column chart')}">`;
    for (let t = 0; t <= max; t += step) {
      svg += `<line class="${t === 0 ? 'baseline' : 'grid'}" x1="${left}" x2="${width - 8}" y1="${y(t)}" y2="${y(t)}"></line>`;
      svg += `<text x="${left - 6}" y="${y(t) + 4}" text-anchor="end">${nf.format(t)}</text>`;
    }
    data.forEach((d, i) => {
      const cx = left + band * i + band / 2;
      const h = (d.value / max) * plotH;
      if (d.value > 0) {
        svg += `<path class="mark" tabindex="0" d="${roundedEnd(cx - barW / 2, y(d.value), barW, h, 'top')}" fill="${SERIES[0]}" data-color="${SERIES[0]}"
          data-value="${nf.format(d.value)}" data-series="${esc(seriesName)}" data-label="${esc(d.tooltip || d.label)}"
          aria-label="${esc(d.label)}: ${nf.format(d.value)} ${esc(seriesName)}"></path>`;
      }
      if (labelled.has(i)) svg += `<text class="value" x="${cx}" y="${y(d.value) - 6}" text-anchor="middle">${nf.format(d.value)}</text>`;
      svg += `<text x="${cx}" y="${height - 8}" text-anchor="middle">${esc(d.short || d.label)}</text>`;
    });
    svg += '</svg>';
    container.innerHTML = svg;
    attachTooltip(container);
  }

  return { SERIES, hBars, columns, niceScale };
})();
