// A4 sticker sheets: 65 per page (5 across, 13 down, 38.1 x 21.2 mm) unless SS_Settings says otherwise.
// Each sticker carries only the barcode and the small code under it.
import { svg, moduleCount } from './code128.js';
import { h, clear } from './ui.js';

const DEFAULTS = {
  'Sticker top margin mm': 10.7, 'Sticker left margin mm': 4.7, 'Sticker column pitch mm': 40.6,
  'Sticker row pitch mm': 21.2, 'Sticker width mm': 38.1, 'Sticker height mm': 21.2, 'Sticker columns': 5, 'Sticker rows': 13,
};

export function layout(settings) {
  const s = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) {
    const v = Number(settings && settings[k]);
    if (settings && settings[k] !== '' && settings[k] !== undefined && !Number.isNaN(v)) s[k] = v;
  }
  const L = {
    top: s['Sticker top margin mm'], left: s['Sticker left margin mm'], colPitch: s['Sticker column pitch mm'],
    rowPitch: s['Sticker row pitch mm'], w: s['Sticker width mm'], h: s['Sticker height mm'],
    cols: Math.max(1, Math.round(s['Sticker columns'])), rows: Math.max(1, Math.round(s['Sticker rows'])),
  };
  L.perSheet = L.cols * L.rows;
  return L;
}

/** One sticker: the barcode filling the width (with blank margins the scanner needs) and the code under it. */
export function sticker(code, L) {
  const quiet = 8;
  const modules = moduleCount(code) + quiet * 2;
  const width = L.w - 1; // half a millimetre spare each side for printer drift
  const barsH = Math.min(14, L.h * 0.62);
  const textH = Math.min(2.4, L.h * 0.12);
  const topPad = Math.max(0.6, (L.h - barsH - 0.5 - textH) / 2);
  const bars = svg(code, { quiet, height: 100 });
  bars.setAttribute('width', width + 'mm');
  bars.setAttribute('height', barsH + 'mm');
  bars.style.cssText = `position:absolute;left:0.5mm;top:${topPad}mm;width:${width}mm;height:${barsH}mm`;
  const text = h('div', { class: 'sticker-text', style: `top:${topPad + barsH + 0.4}mm;font-size:${textH}mm;line-height:${textH}mm` }, code);
  const el = h('div', { class: 'sticker', 'data-code': code, 'data-module-mm': (width / modules).toFixed(3) }, bars, text);
  el.style.width = L.w + 'mm';
  el.style.height = L.h + 'mm';
  return el;
}

/**
 * Sheets of stickers. codes: one entry per sticker, in order. start: first free position on the
 * first sheet (1 = top left), for a sheet that was partly used before.
 */
export function sheets(codes, start, L, opts = {}) {
  const out = [];
  let pos = Math.max(1, Math.min(L.perSheet, start || 1)) - 1;
  let sheet = null;
  const queue = codes.slice();
  if (opts.test) {
    for (let i = 0; i < L.perSheet; i++) queue.push(null);
    pos = 0;
  }
  while (queue.length) {
    if (!sheet || pos >= L.perSheet) {
      if (sheet) pos = 0;
      sheet = h('div', { class: 'sheet' });
      out.push(sheet);
    }
    const code = queue.shift();
    const r = Math.floor(pos / L.cols);
    const c = pos % L.cols;
    const el = code ? sticker(code, L) : h('div', { class: 'sticker test' }, String(pos + 1));
    el.style.position = 'absolute';
    el.style.left = (L.left + c * L.colPitch) + 'mm';
    el.style.top = (L.top + r * L.rowPitch) + 'mm';
    if (!code) { el.style.width = L.w + 'mm'; el.style.height = L.h + 'mm'; }
    if (opts.outline) el.classList.add('outline');
    sheet.appendChild(el);
    pos++;
  }
  return out;
}

/** Prints sheets with the browser's print dialog. Must be printed at 100% ("Actual size"), margins none. */
export function print(codes, start, L, opts) {
  let area = document.getElementById('print-area');
  if (!area) {
    area = h('div', { id: 'print-area', 'aria-hidden': 'true' });
    document.body.appendChild(area);
  }
  clear(area);
  sheets(codes, start, L, opts).forEach((s) => area.appendChild(s));
  const done = () => { clear(area); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => window.print(), 50);
}

/** How many sheets a print needs. */
export function sheetCount(n, start, L) {
  if (!n) return 0;
  return Math.ceil((n + Math.max(1, start) - 1) / L.perSheet);
}
