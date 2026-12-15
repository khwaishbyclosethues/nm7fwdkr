// Charts for Reports: pie charts, a graph of pieces per day and thin bars. Plain SVG drawn here,
// with no outside library. Each thing keeps its own colour everywhere (website is always blue, and
// so on). The colours were checked so colour-blind staff can tell them apart, and every chart also
// shows its numbers as text.
import { h } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';

function sv(tag, attrs, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v);
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}

/** Where pieces sold. The order is fixed: the pie and the graph always draw them this way round. */
export const CHANNELS = [
  { key: 'online', label: 'Website', color: '#257de0' },
  { key: 'other', label: 'WhatsApp / IG / other', color: '#008a17' },
  { key: 'event', label: 'Exhibition', color: '#ee7fac' },
  { key: 'shop', label: 'Shop', color: '#f2a600' },
];
export const PLACE_COLORS = { cp: '#00b894', kol: '#6a4ce2' };
export const OTHER = '#bdbdbd';
export const SOLD = '#3e3e3e';
export const IN_HAND = '#e6d8ce';

/** Sizes from small to big, light blue to dark blue. */
const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
const SIZE_COLORS = { XS: '#84b9f3', S: '#579fee', M: '#2b84e6', L: '#1f6ac6', XL: '#1452a4', XXL: '#0e3d7e' };
const SIZE_ALIAS = { '2XL': 'XXL' };

/** Pie slices for pieces sold by size: XS to XXL in order, anything else as "Other sizes". */
export function sizeSlices(list) {
  const known = {};
  let other = 0;
  const others = [];
  for (const x of list || []) {
    let k = String(x.size || '').toUpperCase().replace(/\s+/g, '');
    if (SIZE_ALIAS[k]) k = SIZE_ALIAS[k];
    if (SIZE_COLORS[k]) known[k] = (known[k] || 0) + x.pieces;
    else { other += x.pieces; others.push(x.size + ' ' + x.pieces); }
  }
  const parts = SIZE_ORDER.filter((k) => known[k]).map((k) => ({ label: k, value: known[k], color: SIZE_COLORS[k] }));
  if (other) parts.push({ label: 'Other sizes', value: other, color: OTHER, note: others.join(', ') });
  return parts;
}

/* ------------------------------------------------------------------ tooltip */

let tipEl = null;
function tip() {
  if (!tipEl) {
    tipEl = h('div', { class: 'viz-tip', role: 'tooltip' });
    tipEl.hidden = true;
    document.body.appendChild(tipEl);
    const hide = () => { tipEl.hidden = true; };
    window.addEventListener('scroll', hide, { passive: true });
    window.addEventListener('hashchange', hide);
    document.addEventListener('pointerdown', (e) => { if (!(e.target instanceof Element) || !e.target.closest('[data-tip]')) hide(); });
  }
  return tipEl;
}

/** rows: [{ value, label, color }]. The value leads; the name follows. */
function showTip(title, rows, x, y) {
  const t = tip();
  t.textContent = '';
  if (title) t.appendChild(h('div', { class: 'viz-tip-title' }, title));
  for (const r of rows) {
    t.appendChild(h('div', { class: 'viz-tip-row' },
      r.color ? h('span', { class: 'k', style: { background: r.color } }) : null,
      h('b', null, r.value), ' ', h('span', null, r.label)));
  }
  t.hidden = false;
  const w = t.offsetWidth, ht = t.offsetHeight;
  const left = Math.min(Math.max(8, x + 14), window.innerWidth - w - 8);
  const top = y - ht - 12 < 8 ? y + 18 : y - ht - 12;
  t.style.left = left + 'px';
  t.style.top = top + 'px';
}

function hoverable(el, title, rows) {
  el.setAttribute('data-tip', '');
  el.addEventListener('pointermove', (e) => showTip(title, rows(), e.clientX, e.clientY));
  el.addEventListener('pointerdown', (e) => showTip(title, rows(), e.clientX, e.clientY));
  el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && tipEl) tipEl.hidden = true; });
  el.addEventListener('focus', () => { const r = el.getBoundingClientRect(); showTip(title, rows(), r.left + r.width / 2, r.top); });
  el.addEventListener('blur', () => { if (tipEl) tipEl.hidden = true; });
}

const pctOf = (v, total) => (total ? Math.round((v / total) * 100) : 0) + '%';

/* ------------------------------------------------------------------ pie */

function arc(c, R, r, a0, a1) {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const pt = (rad, a) => (c + rad * Math.cos(a)).toFixed(2) + ' ' + (c + rad * Math.sin(a)).toFixed(2);
  return `M${pt(R, a0)}A${R} ${R} 0 ${large} 1 ${pt(R, a1)}L${pt(r, a1)}A${r} ${r} 0 ${large} 0 ${pt(r, a0)}Z`;
}

/**
 * A pie (with the total in the middle) and, beside it, a list of every slice with its count and share.
 * parts: [{ label, value, color, note }]; slices at 0 are left out.
 */
export function pie({ parts, unit = 'pieces', size = 168, label = '' }) {
  const shown = parts.filter((p) => p.value > 0);
  const total = shown.reduce((t, p) => t + p.value, 0);
  const c = size / 2, R = c - 1, r = Math.round(c * 0.6);
  const desc = (label ? label + ': ' : '') + shown.map((p) => `${p.label} ${p.value} (${pctOf(p.value, total)})`).join(', ');
  const svg = sv('svg', { class: 'pie-svg', viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: 'img', 'aria-label': desc });
  if (shown.length === 1) {
    const ring = sv('circle', { cx: c, cy: c, r: (R + r) / 2, fill: 'none', stroke: shown[0].color, 'stroke-width': R - r });
    hoverable(ring, null, () => [{ value: `${total} · 100%`, label: shown[0].label, color: shown[0].color }]);
    svg.appendChild(ring);
  } else {
    let a = -Math.PI / 2;
    for (const p of shown) {
      const sweep = (p.value / total) * Math.PI * 2;
      const slice = sv('path', { d: arc(c, R, r, a, a + sweep), fill: p.color, stroke: '#fff', 'stroke-width': 2, 'stroke-linejoin': 'round' });
      hoverable(slice, null, () => [{ value: `${p.value} · ${pctOf(p.value, total)}`, label: p.label + (p.note ? ' (' + p.note + ')' : ''), color: p.color }]);
      svg.appendChild(slice);
      a += sweep;
    }
  }
  svg.appendChild(sv('text', { x: c, y: c + 4, 'text-anchor': 'middle', class: 'pie-total' }, String(total)));
  svg.appendChild(sv('text', { x: c, y: c + 22, 'text-anchor': 'middle', class: 'pie-unit' }, unit));
  return h('figure', { class: 'viz pie' }, svg,
    h('ul', { class: 'viz-legend' }, shown.map((p) => h('li', null,
      h('span', { class: 'sw', style: { background: p.color } }),
      h('span', { class: 'lg-name' }, p.label, p.note ? h('span', { class: 'small muted' }, ' (' + p.note + ')') : null),
      h('b', null, p.value),
      h('span', { class: 'pct' }, pctOf(p.value, total))))));
}

/* ------------------------------------------------------------------ pieces per day */

const dayFmt = (d, opts) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', ...opts });
export const shortDay = (d) => dayFmt(d, { day: 'numeric', month: 'short' });
export const longDay = (d) => dayFmt(d, { weekday: 'short', day: 'numeric', month: 'short' });

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))));
  const m = raw / p;
  return Math.max(1, (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p);
}

function topRounded(x, y, w, ht, rad) {
  const r = Math.min(rad, w / 2, ht);
  return `M${x} ${y + ht}L${x} ${y + r}Q${x} ${y} ${x + r} ${y}L${x + w - r} ${y}Q${x + w} ${y} ${x + w} ${y + r}L${x + w} ${y + ht}Z`;
}

/**
 * Columns of pieces sold per day (per week past two months), stacked by where they sold, with a
 * dashed line for the daily average and a "Show the numbers" table underneath.
 * days: [{ day, pieces, online, other, event, shop }]
 */
export function dayGraph({ days, series = CHANNELS }) {
  let buckets = days.map((d) => ({ ...d, label: shortDay(d.day), title: longDay(d.day) }));
  let per = 'day';
  if (days.length > 62) {
    per = 'week';
    buckets = [];
    for (let i = 0; i < days.length; i += 7) {
      const chunk = days.slice(i, i + 7);
      const b = { pieces: 0, label: shortDay(chunk[0].day), title: longDay(chunk[0].day) + ' to ' + longDay(chunk[chunk.length - 1].day) };
      for (const s of series) b[s.key] = chunk.reduce((t, d) => t + (d[s.key] || 0), 0);
      b.pieces = chunk.reduce((t, d) => t + d.pieces, 0);
      buckets.push(b);
    }
  }
  const used = series.filter((s) => buckets.some((b) => b[s.key] > 0));
  const total = buckets.reduce((t, b) => t + b.pieces, 0);
  const avg = total / Math.max(1, buckets.length);
  const plot = h('div', { class: 'viz-plot' });
  const H = 210, padTop = 20, axisB = 24, left = 30, right = 6;

  function draw(W) {
    const plotW = W - left - right, plotH = H - padTop - axisB;
    const max = Math.max(1, ...buckets.map((b) => b.pieces));
    const step = niceStep(max / 4);
    const top = Math.ceil(max / step) * step;
    const y = (v) => padTop + plotH - (v / top) * plotH;
    const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img',
      'aria-label': `Pieces sold each ${per}: ${total} in all, the most in one ${per} ${max}. The numbers are in the table below.` });
    for (let v = step; v <= top; v += step) {
      svg.appendChild(sv('line', { x1: left, x2: W - right, y1: y(v), y2: y(v), class: 'viz-grid' }));
      svg.appendChild(sv('text', { x: left - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'viz-tick' }, String(v)));
    }
    svg.appendChild(sv('text', { x: left - 6, y: y(0) + 4, 'text-anchor': 'end', class: 'viz-tick' }, '0'));
    const n = buckets.length, band = plotW / n;
    const barW = Math.max(2, Math.min(24, band - 2));
    let maxI = 0;
    buckets.forEach((b, i) => { if (b.pieces > buckets[maxI].pieces) maxI = i; });
    buckets.forEach((b, i) => {
      const g = sv('g', { class: 'viz-col' });
      const x = left + i * band + (band - barW) / 2;
      let cum = 0;
      const segs = used.filter((s) => b[s.key] > 0);
      segs.forEach((s, j) => {
        const v = b[s.key];
        const yTop = y(cum + v);
        let yBot = y(cum);
        if (j > 0) yBot -= 2; // 2px of white between the parts of a column
        const ht = Math.max(1, yBot - yTop);
        const last = j === segs.length - 1;
        g.appendChild(last ? sv('path', { d: topRounded(x, yTop, barW, ht, 4), fill: s.color, class: 'seg' })
          : sv('rect', { x, y: yTop, width: barW, height: ht, fill: s.color, class: 'seg' }));
        cum += v;
      });
      const hit = sv('rect', { x: left + i * band, y: padTop, width: band, height: plotH, fill: 'transparent' });
      hoverable(hit, b.title, () => [{ value: b.pieces, label: b.pieces === 1 ? 'piece in all' : 'pieces in all' }]
        .concat(used.filter((s) => b[s.key] > 0).map((s) => ({ value: b[s.key], label: s.label, color: s.color }))));
      g.appendChild(hit);
      svg.appendChild(g);
    });
    svg.appendChild(sv('line', { x1: left, x2: W - right, y1: y(0) + 0.5, y2: y(0) + 0.5, class: 'viz-base' }));
    // The busiest day gets its number; the axis and the table carry the rest.
    if (buckets[maxI].pieces > 0) {
      const cx = left + maxI * band + band / 2;
      svg.appendChild(sv('text', { x: Math.min(Math.max(cx, left + 8), W - right - 8), y: y(buckets[maxI].pieces) - 5, 'text-anchor': 'middle', class: 'viz-val' },
        String(buckets[maxI].pieces)));
    }
    if (n > 1 && avg > 0) {
      svg.appendChild(sv('line', { x1: left, x2: W - right, y1: y(avg), y2: y(avg), class: 'viz-avg' }));
    }
    // Every k-th date, counted back from the last one, so that dates sit at least 52px apart.
    const k = Math.max(1, Math.ceil(52 / band));
    for (let i = n - 1; i >= 0; i -= k) {
      const cx = left + i * band + band / 2;
      const anchor = cx - 18 < 0 ? 'start' : cx + 18 > W ? 'end' : 'middle';
      const tx = anchor === 'start' ? 2 : anchor === 'end' ? W - 2 : cx;
      svg.appendChild(sv('text', { x: tx, y: H - 6, 'text-anchor': anchor, class: 'viz-tick' }, buckets[i].label));
    }
    plot.textContent = '';
    plot.appendChild(svg);
  }

  let last = 0;
  const ro = new ResizeObserver(() => {
    const w = Math.floor(plot.clientWidth);
    if (w > 0 && w !== last) { last = w; draw(w); }
  });
  ro.observe(plot);

  return h('figure', { class: 'viz' },
    used.length > 1 || (buckets.length > 1 && avg > 0) ? h('div', { class: 'viz-keys' },
      used.length > 1 ? used.map((s) => h('span', null, h('span', { class: 'sw', style: { background: s.color } }), s.label)) : null,
      buckets.length > 1 && avg > 0 ? h('span', null, h('span', { class: 'sw-avg' }), 'Average ' + (Math.round(avg * 10) / 10).toLocaleString('en-IN') + ' a ' + per) : null) : null,
    plot,
    h('details', { class: 'viz-table' }, h('summary', null, 'Show the numbers'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, h('th', null, per === 'week' ? 'Week from' : 'Day'), used.map((s) => h('th', { class: 'num' }, s.label)), h('th', { class: 'num' }, 'All'))),
        h('tbody', null, buckets.map((b) => h('tr', null, h('td', null, b.title), used.map((s) => h('td', { class: 'num' }, b[s.key] || 0)),
          h('td', { class: 'num' }, h('b', null, b.pieces)))))))));
}

/* ------------------------------------------------------------------ thin bars */

/** A thin bar split into parts that sit side by side, e.g. sold and still in hand. */
export function splitBar(parts) {
  const shown = parts.filter((p) => p.value > 0);
  const total = shown.reduce((t, p) => t + p.value, 0);
  return h('div', { class: 'split', role: 'img', 'aria-label': shown.map((p) => p.label + ' ' + p.value).join(', ') },
    shown.map((p) => h('span', { style: { flexGrow: String(p.value / Math.max(1, total)), background: p.color } })));
}

/** One thin bar out of the biggest in its list. */
export function lengthBar(value, max) {
  return h('div', { class: 'hbar', 'aria-hidden': 'true' }, h('span', { style: { width: Math.max(2, (value / Math.max(1, max)) * 100) + '%' } }));
}
