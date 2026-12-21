// Labels, printed one of two ways:
// - the TSC TE244 roll: 40 x 25 mm labels, 2 across, unless SS_Settings says otherwise. Each printed page is one
//   row of labels; the printer finds the start of the next row by itself. Bars are 0.25 mm wide: exactly 2 dots
//   of the printer's 8 dots per mm (203 dpi), which reads well with a phone.
// - an A4 sticker sheet on a normal printer: 48 labels of 45.7 x 21.2 mm (4 across, 12 down) unless SS_Settings
//   says otherwise. Bars are 0.3 mm wide where they fit, so ink that spreads a little still scans.
// Each label carries only the barcode and the code under it. The barcode leaves out the "KH-".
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

// An A4 sheet of 48 stickers, 45.7 x 21.2 mm. The pack of another sheet gives its own numbers.
const A4_DEFAULTS = {
  'A4 labels across': 4, 'A4 labels down': 12, 'A4 label width mm': 45.7, 'A4 label height mm': 21.2,
  'A4 gap across mm': 2.6, 'A4 gap down mm': 0, 'A4 top margin mm': 21.5, 'A4 left margin mm': 9.75,
};
export const A4_KEYS = Object.keys(A4_DEFAULTS);
export const A4_W = 210;
export const A4_H = 297;

function withDefaults(defaults, settings) {
  const s = { ...defaults };
  for (const k of Object.keys(defaults)) {
    const v = Number(settings && settings[k]);
    if (settings && settings[k] !== '' && settings[k] !== undefined && settings[k] !== null && !Number.isNaN(v)) s[k] = v;
  }
  return s;
}

export function layout(settings) {
  const s = withDefaults(DEFAULTS, settings);
  const L = {
    kind: 'roll',
    w: s['Label width mm'], h: s['Label height mm'], cols: Math.max(1, Math.round(s['Labels across'])), gap: s['Label gap mm'],
    pageW: s['Roll width mm'], dx: s['Label move right mm'], dy: s['Label move down mm'],
  };
  L.pageH = L.h;
  L.colPitch = L.w + L.gap;
  // The labels sit in the middle of the roll; "move right" nudges them.
  L.left = (L.pageW - (L.cols * L.w + (L.cols - 1) * L.gap)) / 2 + L.dx;
  L.rows = 1;
  L.rowPitch = L.h;
  L.top = L.dy;
  L.perPage = L.cols;
  return L;
}

/** The layout of an A4 sticker sheet: labels across and down from the top left corner of the page. */
export function a4Layout(settings) {
  const s = withDefaults(A4_DEFAULTS, settings);
  const L = {
    kind: 'a4',
    w: s['A4 label width mm'], h: s['A4 label height mm'],
    cols: Math.max(1, Math.round(s['A4 labels across'])), rows: Math.max(1, Math.round(s['A4 labels down'])),
    gap: s['A4 gap across mm'], gapY: s['A4 gap down mm'], top: s['A4 top margin mm'], left: s['A4 left margin mm'],
    pageW: A4_W, pageH: A4_H,
  };
  L.colPitch = L.w + L.gap;
  L.rowPitch = L.h + L.gapY;
  L.perPage = L.cols * L.rows;
  return L;
}

/** What is wrong with an A4 layout (labels past the edge of the page), or '' when it fits. */
export function a4Problem(L) {
  const right = L.left + L.cols * L.w + (L.cols - 1) * L.gap;
  const bottom = L.top + L.rows * L.h + (L.rows - 1) * L.gapY;
  if (right > A4_W + 0.01) return `The labels reach ${Math.round(right * 10) / 10} mm across, but A4 is ${A4_W} mm wide. Check the numbers on the pack.`;
  if (bottom > A4_H + 0.01) return `The labels reach ${Math.round(bottom * 10) / 10} mm down, but A4 is ${A4_H} mm tall. Check the numbers on the pack.`;
  return '';
}

/** The value a setting has in an A4 layout, for the alignment form. */
export function a4Value(L, k) {
  return {
    'A4 labels across': L.cols, 'A4 labels down': L.rows, 'A4 label width mm': L.w, 'A4 label height mm': L.h,
    'A4 gap across mm': L.gap, 'A4 gap down mm': L.gapY, 'A4 top margin mm': L.top, 'A4 left margin mm': L.left,
  }[k];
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
  if (L.kind === 'a4') {
    // A normal printer has dots far finer than the TSC: bars a little wider where they fit, with room either side.
    mod = [0.3, 0.25, 0.2, 0.15].find((m) => modules * m <= L.w - 4) || 0.15;
  } else if (modules * mod > L.w - 2) mod = DOT; // a label too narrow for 0.25 mm bars: thinner bars rather than cut off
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
 * Pages of labels: one page per row of the roll, or per A4 sheet. codes: one entry per label, in order.
 * opts.test: one test page instead (opts.sample: a code for its barcode); opts.outline: dashed label outlines;
 * opts.start: on an A4 sheet, the label to start at (1 is the top left; the ones before it are left blank).
 */
export function sheets(codes, L, opts = {}) {
  const out = [];
  const queue = opts.test ? Array.from({ length: L.perPage }, () => null) : codes.slice();
  let page = null;
  let pos = opts.test ? 0 : firstPos(L, opts.start);
  if (pos && queue.length) {
    page = newPage(L);
    out.push(page);
  }
  while (queue.length) {
    if (!page || pos >= L.perPage) {
      page = newPage(L);
      out.push(page);
      pos = 0;
    }
    const code = queue.shift();
    const col = pos % L.cols;
    const row = Math.floor(pos / L.cols);
    const left = L.left + col * L.colPitch;
    const el = opts.test ? testLabel(pos + 1, L, left, opts.sample) : sticker(code, L, left);
    el.style.position = 'absolute';
    el.style.left = left + 'mm';
    el.style.top = (L.top + row * L.rowPitch) + 'mm';
    if (opts.outline) el.classList.add('outline');
    page.appendChild(el);
    pos++;
  }
  return out;
}

function newPage(L) {
  const page = h('div', { class: 'sheet' + (L.kind === 'a4' ? ' a4' : '') });
  page.style.width = L.pageW + 'mm';
  page.style.height = L.pageH + 'mm';
  return page;
}

/** Where the first label goes: 0 on the roll or a new sheet, start - 1 on a partly used A4 sheet. */
function firstPos(L, start) {
  if (L.kind !== 'a4') return 0;
  const n = Math.floor(Number(start) || 1);
  return Math.min(Math.max(n, 1), L.perPage) - 1;
}

/** Prints with the browser's print window: one page per row of the roll (as big as the row), or per A4 sheet. */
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

/** How many rows of the roll, or A4 sheets, a print uses. start: the first label on a partly used A4 sheet. */
export function sheetCount(n, L, start) {
  return n ? Math.ceil((n + firstPos(L, start)) / L.perPage) : 0;
}

/** The label to start at next time on the last A4 sheet of a print, or 0 when that sheet is used up. */
export function nextStart(n, L, start) {
  if (!n || L.kind !== 'a4') return 0;
  const used = (n + firstPos(L, start)) % L.perPage;
  return used ? used + 1 : 0;
}
