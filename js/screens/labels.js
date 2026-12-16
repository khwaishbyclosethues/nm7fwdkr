// Stickers: make a list of sizes and how many labels each, then print them on the TSC label printer (rows of 2).
import { h, put, add, clear, icon, designNo, toast, dialog, debounce, shopifyImg } from '../ui.js';
import { catalog, call } from '../api.js';
import { S, can, recall, remember } from '../state.js';
import { KeyTiming } from '../scanner.js';
import { layout, layoutValue, sheets, print, sheetCount } from '../stickers.js';
import { field } from './scan.js';

function loadList() { return recall('labels', { list: [] }); }
function saveList(st) { remember('labels', st); }

/** Adds sizes to the sticker list: a number of copies each, or 'stock' for one per piece in hand. */
export function addToLabels(sizes, copies) {
  const st = loadList();
  for (const s of sizes) {
    const n = copies === 'stock' ? Math.max(0, s.total || 0) : Number(copies) || 1;
    if (!n) continue;
    const line = st.list.find((l) => l.code === s.code);
    if (line) line.copies += n; else st.list.push({ code: s.code, copies: n });
  }
  saveList(st);
}

export function renderLabels(view) {
  const st = loadList();
  const L = () => layout(S.me.settings);
  const listBox = h('section', { class: 'card' });
  const addBox = h('section', { class: 'card' });
  const printBox = h('section', { class: 'card' });
  put(view, h('div', { class: 'two-col' }, h('div', null, addBox, listBox), h('div', null, printBox)));

  /* ---------------------------------------------------------------- adding */
  const results = h('div', { class: 'pick-list' });
  const search = h('input', { class: 'input search', type: 'search', placeholder: 'Find a design: number, name or code', 'aria-label': 'Find a design',
    oninput: debounce(() => drawResults(), 150) });
  const codeBox = h('input', { class: 'input mono', placeholder: 'Or scan / type a code', autocapitalize: 'characters', spellcheck: 'false', 'aria-label': 'Code' });
  const timing = new KeyTiming();
  codeBox.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addCode(codeBox.value); codeBox.value = ''; timing.reset(); } else if (e.key.length === 1) timing.key();
  });
  function addCode(code) {
    const s = catalog.find(code);
    if (!s) { toast('No size has the code ' + String(code).toUpperCase(), 'error'); return; }
    addToLabels([s], 1);
    Object.assign(st, loadList());
    drawList();
    toast('Added 1 sticker for ' + s.code, 'ok');
  }
  S.codeHandler = addCode;

  add(addBox, h('h2', null, 'Add stickers'), search, codeBox, results);

  function drawResults() {
    const q = search.value.trim();
    clear(results);
    if (!q) return;
    const found = catalog.search(q, 8);
    if (!found.length) { add(results, h('p', { class: 'muted small' }, 'No design found.')); return; }
    add(results, found.map((d) => h('div', { class: 'pick' },
      d.image ? h('img', { src: shopifyImg(d.image, 100), alt: '', loading: 'lazy' }) : h('div', { class: 'thumb-empty' }),
      h('div', { class: 'grow' }, h('div', null, h('span', { class: 'dno' }, designNo(d.no)), ' ', d.title),
        h('div', { class: 'small muted' }, d.sizes.length + ' sizes')),
      h('button', { class: 'btn small', onclick: () => pickSizes(d) }, 'Choose sizes'))));
  }

  async function pickSizes(d) {
    const seeStock = can('stock:view');
    const inputs = d.sizes.map((s) => ({ s, inp: h('input', { class: 'input num-in', type: 'number', min: 0, max: 500, value: 1, inputmode: 'numeric', 'aria-label': 'Stickers for ' + s.code }) }));
    const set = (fn) => inputs.forEach((x) => { x.inp.value = fn(x.s); });
    const body = h('div', null,
      h('div', { class: 'row gap wrap' },
        h('button', { class: 'btn small', onclick: () => set(() => 1) }, '1 each'),
        seeStock ? h('button', { class: 'btn small', onclick: () => set((s) => Math.max(0, s.total || 0)) }, 'One per piece in hand') : null,
        h('button', { class: 'btn small', onclick: () => set(() => 0) }, 'None')),
      h('table', { class: 'table' }, h('tbody', null, inputs.map(({ s, inp }) => h('tr', null,
        h('td', { class: 'mono' }, s.code), h('td', null, [s.colour, s.size].filter(Boolean).join(' · ')),
        seeStock ? h('td', { class: 'small muted' }, s.total + ' in hand') : null,
        h('td', null, inp))))));
    const ok = await dialog(designNo(d.no) + ' ' + d.title, body, [{ label: 'Add to list', value: true, kind: 'primary' }, { label: 'Cancel', value: false }]);
    if (!ok) return;
    for (const { s, inp } of inputs) {
      const n = Math.max(0, Math.min(500, Math.floor(Number(inp.value) || 0)));
      if (n) addToLabels([s], n);
    }
    Object.assign(st, loadList());
    drawList();
  }

  /* ---------------------------------------------------------------- the list */
  function drawList() {
    const total = st.list.reduce((t, l) => t + l.copies, 0);
    put(listBox, 
      h('div', { class: 'row between' }, h('h2', null, 'Sticker list'), st.list.length ? h('button', { class: 'btn small', onclick: async () => {
        const ok = await dialog('Clear the sticker list?', h('p', null, 'Nothing is printed or changed in the sheet.'), [{ label: 'Clear', value: true, kind: 'danger' }, { label: 'Keep', value: false }]);
        if (ok) { st.list = []; saveList(st); drawList(); drawPrint(); }
      } }, 'Clear') : null),
      st.list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, h('th', null, 'Code'), h('th', null, 'Design'), h('th', { class: 'num' }, 'Stickers'), h('th', null, ''))),
        h('tbody', null, st.list.map((l) => {
          const s = catalog.find(l.code);
          const step = (d) => { l.copies = Math.max(1, Math.min(500, l.copies + d)); saveList(st); drawList(); drawPrint(); };
          return h('tr', null,
            h('td', { class: 'mono' }, l.code),
            h('td', null, s ? designNo(s.design.no) + ' ' + s.design.title : '(code no longer in the list)', s ? h('div', { class: 'small muted' }, [s.colour, s.size].filter(Boolean).join(' · ')) : null),
            h('td', { class: 'num nowrap' },
              h('button', { class: 'btn icon-btn small', 'aria-label': 'One less', onclick: () => step(-1) }, icon('minus')),
              h('span', { class: 'qty' }, l.copies),
              h('button', { class: 'btn icon-btn small', 'aria-label': 'One more', onclick: () => step(1) }, icon('plus'))),
            h('td', null, h('button', { class: 'btn small', 'aria-label': 'Remove', onclick: () => { st.list = st.list.filter((x) => x !== l); saveList(st); drawList(); drawPrint(); } }, icon('close'))));
        })),
        h('tfoot', null, h('tr', null, h('td', { colspan: 2 }, 'Total'), h('td', { class: 'num' }, h('b', null, total)), h('td', null, ''))))) : h('p', { class: 'muted' }, 'No stickers yet. Find a design above, or open a design in Find and tap "1 sticker per size".'));
    drawPrint();
  }

  /* ---------------------------------------------------------------- printing */
  function codesInOrder() {
    const out = [];
    for (const l of st.list) for (let i = 0; i < l.copies; i++) out.push(l.code);
    return out;
  }

  function drawPrint() {
    const lay = L();
    const codes = codesInOrder();
    const n = codes.length;
    const rows = sheetCount(n, lay);
    const blank = rows * lay.cols - n;
    put(printBox,
      h('h2', null, 'Print'),
      h('p', null, h('b', null, n), n === 1 ? ' label' : ' labels', ' on ', h('b', null, rows), rows === 1 ? ' row' : ' rows', ' of the roll (',
        lay.cols, ' across, ', lay.w, ' × ', lay.h, ' mm).'),
      blank ? h('p', { class: 'help' }, blank === 1 ? 'The last row has a label left blank. Add one more sticker to use it.' : `The last row has ${blank} labels left blank.`) : null,
      h('div', { class: 'row gap wrap' },
        h('button', { class: 'btn primary', disabled: !n, onclick: () => print(codes, lay) }, icon('print'), 'Print labels'),
        h('button', { class: 'btn', disabled: !n, onclick: () => preview(codes, lay) }, 'Preview')),
      h('div', { class: 'tips' },
        h('b', null, 'Print from the computer the TSC printer is plugged into. In the print window choose:'),
        h('ul', null, h('li', null, 'Printer: TSC TTP-244 Pro'),
          h('li', null, `Paper size: the STOCKSHELF label size (${lay.pageW} × ${lay.pageH} mm), under More settings`),
          h('li', null, 'Scale: Default or 100, not "Fit to page"'),
          h('li', null, 'Margins: None'), h('li', null, 'Headers and footers: off')),
        h('p', { class: 'small muted' }, 'The setup guide shows how to make the label size in the printer settings once.')),
      can('settings') ? alignBox(lay) : null);
  }

  function preview(codes, lay) {
    const pages = sheets(codes, lay, { outline: true });
    const shown = pages.slice(0, 6);
    const wrap = h('div', { class: 'preview-wrap roll' }, shown,
      pages.length > shown.length ? h('p', { class: 'muted' }, `…and ${pages.length - shown.length} more row(s).`) : null);
    dialog('Preview (real size)', wrap);
  }

  function alignBox(lay) {
    const keys = [['Label width mm', 'Label width'], ['Label height mm', 'Label height'], ['Labels across', 'Labels across'],
      ['Label gap mm', 'Gap between labels'], ['Roll width mm', 'Backing paper width'],
      ['Label move right mm', 'Move right (− for left)'], ['Label move down mm', 'Move down (− for up)']];
    const vals = {};
    const inputs = keys.map(([k, label]) => {
      const cur = S.me.settings[k] !== undefined && S.me.settings[k] !== '' ? S.me.settings[k] : layoutValue(lay, k);
      vals[k] = cur;
      return field(label + (k.endsWith('mm') ? ' (mm)' : ''), h('input', { class: 'input', type: 'number', step: k === 'Labels across' ? '1' : '0.25',
        value: cur, inputmode: 'decimal', oninput: (e) => { vals[k] = e.target.value; } }));
    });
    const sample = (catalog.sizes.find((x) => x.onWebsite) || catalog.sizes[0] || {}).code;
    return h('details', { class: 'align' },
      h('summary', null, 'Label size and alignment (Admin)'),
      h('p', { class: 'help' }, 'Print a test row first. Each label shows a box, its number and a sample barcode. If the box is cut off, or sits closer to one side, change "Move right" or "Move down" by the gap you see (in millimetres), print again, then save. Try scanning the sample barcode with a phone.'),
      h('div', { class: 'align-grid' }, inputs),
      h('div', { class: 'row gap wrap' },
        h('button', { class: 'btn', onclick: () => print([], layout({ ...S.me.settings, ...vals }), { test: true, sample }) }, 'Print test row'),
        h('button', { class: 'btn primary', onclick: async () => {
          try {
            S.me.settings = await call('settingsSave', { values: vals });
            toast('Label settings saved for everyone.', 'ok');
            drawPrint();
          } catch (e) {
            toast(/cannot be changed here/.test(e.message) ? 'The sheet needs the new STOCKSHELF code first (setup guide steps 1, 2, 4, 6 and 7).' : e.message, 'error');
          }
        } }, 'Save')));
  }

  drawList();
  return () => { S.codeHandler = null; };
}

