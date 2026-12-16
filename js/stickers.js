// Labels for the TSC TTP-244 Pro: a roll of 40 x 25 mm labels, 2 across, unless SS_Settings says otherwise.
// Each printed page is one row of labels; the printer finds the start of the next row by itself.
// Each label carries only the barcode and the code under it. The barcode leaves out the "KH-" so its bars
// can be 0.25 mm wide: exactly 2 dots of the printer's 8 dots per mm (203 dpi), which reads well with a phone.
import { svg, moduleCount } from './code128.js';
import { h, clear } from './ui.js';
import { barcodeText } from './api.js';

const DOT = 0.125; // mm: one dot of a 203 dpi printer
const MODULE = 2 * DOT; // mm: the narrowest bar

const DEFAULTS = {
  'Label width mm': 40, 'Label height mm': 25, 'Labels across': 2, 'Label gap mm': 2,
  'Roll width mm': 84, 'Label move right mm': 0, 'Label move down mm': 0,
};
export const LABEL_KEYS = Object.keys(DEFAULTS);

export function layout(settings) {
  const s = { ...DEFAULTS };
  for (const k of LABEL_KEYS) {
    const v = Number(settings && settings[k]);
    if (settings && settings[k] !== '' && settings[k] !== undefined && settings[k] !== null && !Number.isNaN(v)) s[k] = v;
  }
  const L = {
    w: s['Label width mm'], h: s['Label height mm'], cols: Math.max(1, Math.round(s['Labels across'])), gap: s['Label gap mm'],
    pageW: s['Roll width mm'], dx: s['Label move right mm'], dy: s['Label move down mm'],
  };
  L.pageH = L.h;
  L.colPitch = L.w + L.gap;
  // The labels sit in the middle of the roll; "move right" nudges them.
  L.left = (L.pageW - (L.cols * L.w + (L.cols - 1) * L.gap)) / 2 + L.dx;
  L.perPage = L.cols;
  return L;
}

/** The value a setting has in this layout, for the alignment form. */
export function layoutValue(L, k) {
  return {
    'Label width mm': L.w, 'Label height mm': L.h, 'Labels across': L.cols, 'Label gap mm': L.gap,
    'Roll width mm': L.pageW, 'Label move right mm': L.dx, 'Label move down mm': L.dy,
  }[k];
}

const snap = (mm) => Math.round(mm / DOT) * DOT; // onto the printer's dots

/**
 * One label: the barcode in the middle (bars 0.25 mm, blank space each side for the scanner) and the
 * full code under it. labelLeft: where the label starts on the page, so the bars land on whole dots.
 */
export function sticker(code, L, labelLeft = 0) {
  const text = barcodeText(code);
  const modules = moduleCount(text);
  let mod = MODULE;
  if (modules * mod > L.w - 2) mod = DOT; // a label too narrow for 0.25 mm bars: thinner bars rather than cut off
  const barsW = modules * mod;
  const barsH = Math.min(13, L.h * 0.52);
  const textH = Math.min(3, L.h * 0.12);
  const top = Math.max(1, (L.h - barsH - 0.8 - textH) / 2);
  const x = snap(labelLeft + (L.w - barsW) / 2) - labelLeft;
  const bars = svg(text, { quiet: 0, height: 100 });
  bars.setAttribute('width', barsW + 'mm');
  bars.setAttribute('height', barsH + 'mm');
  bars.style.cssText = `position:absolute;left:${x}mm;top:${top}mm;width:${barsW}mm;height:${barsH}mm`;
  const caption = h('div', { class: 'sticker-text', style: `top:${top + barsH + 0.8}mm;font-size:${textH}mm;line-height:${textH}mm` }, code);
  const el = h('div', { class: 'sticker', 'data-code': code, 'data-bars': text, 'data-module-mm': String(mod) }, bars, caption);
  el.style.width = L.w + 'mm';
  el.style.height = L.h + 'mm';
  return el;
}

/** A test label: its outline, the middle, its number and a sample barcode, to check where the print falls. */
function testLabel(n, L, labelLeft, sample) {
  const el = sample ? sticker(sample, L, labelLeft) : h('div', { class: 'sticker' });
  el.classList.add('test');
  el.style.width = L.w + 'mm';
  el.style.height = L.h + 'mm';
  el.appendChild(h('div', { class: 'test-box' }));
  el.appendChild(h('div', { class: 'test-no' }, String(n)));
  return el;
}

/**
 * Pages of labels: one page per row of the roll. codes: one entry per label, in order.
 * opts.test: one test row instead (opts.sample: a code for its barcode); opts.outline: dashed label outlines.
 */
export function sheets(codes, L, opts = {}) {
  const out = [];
  const queue = opts.test ? Array.from({ length: L.cols }, () => null) : codes.slice();
  let page = null;
  let pos = 0;
  while (queue.length) {
    if (!page || pos >= L.cols) {
      page = h('div', { class: 'sheet' });
      page.style.width = L.pageW + 'mm';
      page.style.height = L.pageH + 'mm';
      out.push(page);
      pos = 0;
    }
    const code = queue.shift();
    const left = L.left + pos * L.colPitch;
    const el = opts.test ? testLabel(pos + 1, L, left, opts.sample) : sticker(code, L, left);
    el.style.position = 'absolute';
    el.style.left = left + 'mm';
    el.style.top = L.dy + 'mm';
    if (opts.outline) el.classList.add('outline');
    page.appendChild(el);
    pos++;
  }
  return out;
}

/** Prints with the browser's print window: one page per row, the page as big as one row of the roll. */
export function print(codes, L, opts) {
  let area = document.getElementById('print-area');
  if (!area) {
    area = h('div', { id: 'print-area', 'aria-hidden': 'true' });
    document.body.appendChild(area);
  }
  let size = document.getElementById('print-page-size');
  if (!size) {
    size = h('style', { id: 'print-page-size' });
    document.head.appendChild(size);
  }
  size.textContent = `@media print { @page { size: ${L.pageW}mm ${L.pageH}mm; margin: 0; } }`;
  clear(area);
  sheets(codes, L, opts).forEach((s) => area.appendChild(s));
  const done = () => { clear(area); size.textContent = ''; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => window.print(), 50);
}

/** How many rows of the roll a print uses. */
export function sheetCount(n, L) {
  return n ? Math.ceil(n / L.cols) : 0;
}
