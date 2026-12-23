// Stickers: make a list of sizes and how many labels each, then print them on the TSC label printer (rows of 2)
// or on A4 sticker sheets with a normal printer (a new sheet, or a partly used one from a chosen label).
import { h, put, add, clear, icon, designNo, toast, dialog, debounce, shopifyImg } from '../ui.js';
import { catalog, call } from '../api.js';
import { S, can, recall, remember } from '../state.js';
import { KeyTiming } from '../scanner.js';
import { layout, layoutValue, a4Layout, a4Value, a4Problem, A4_KEYS, sheets, print, sheetCount, nextStart } from '../stickers.js';
import { field, seg } from './scan.js';

function loadList() { return recall('labels', { list: [] }); }
function saveList(st) { remember('labels', st); }

/** Adds sizes to the sticker list: a number of copies each, or 'stock' for one per piece (in hand and not scanned yet). */
export function addToLabels(sizes, copies) {
  const st = loadList();
  for (const s of sizes) {
    const n = copies === 'stock' ? Math.max(0, (s.total || 0) + (s.ns || 0)) : Number(copies) || 1;
    if (!n) continue;
    const line = st.list.find((l) => l.code === s.code);
    if (line) line.copies += n; else st.list.push({ code: s.code, copies: n });
  }
  saveList(st);
}

export function renderLabels(view) {
  const st = loadList();
  if (st.mode !== 'a4') st.mode = 'roll';
  const L = () => (st.mode === 'a4' ? a4Layout(S.me.settings) : layout(S.me.settings));
  // A partly used A4 sheet: the first free label. Not kept: the next sheet may be a new one.
  let usedSheet = false;
  let startAt = 1;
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
        seeStock ? h('button', { class: 'btn small', title: 'In hand and not scanned yet', onclick: () => set((s) => Math.max(0, (s.total || 0) + (s.ns || 0))) }, 'One per piece') : null,
        h('button', { class: 'btn small', onclick: () => set(() => 0) }, 'None')),
      h('table', { class: 'table' }, h('tbody', null, inputs.map(({ s, inp }) => h('tr', null,
        h('td', { class: 'mono' }, s.code), h('td', null, [s.colour, s.size].filter(Boolean).join(' · ')),
        seeStock ? h('td', { class: 'small muted' }, s.total + ' in hand', s.ns ? ' · ' + s.ns + ' not scanned' : '') : null,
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
    const a4 = lay.kind === 'a4';
    const codes = codesInOrder();
    const n = codes.length;
    const problem = a4 ? a4Problem(lay) : '';
    if (startAt > lay.perPage) startAt = 1;
    const start = a4 && usedSheet ? startAt : 1;
    const pages = sheetCount(n, lay, start);
    const mode = seg(['roll', 'a4'], st.mode, (v) => { st.mode = v; saveList(st); drawPrint(); }, ['TSC label roll', 'A4 sticker sheet']);
    mode.setAttribute('aria-label', 'Print on');
    let info;
    if (!a4) {
      const blank = pages * lay.cols - n;
      info = [
        h('p', null, h('b', null, n), n === 1 ? ' label' : ' labels', ' on ', h('b', null, pages), pages === 1 ? ' row' : ' rows', ' of the roll (',
          lay.cols, ' across, ', lay.w, ' × ', lay.h, ' mm).'),
        blank ? h('p', { class: 'help' }, blank === 1 ? 'The last row has a label left blank. Add one more sticker to use it.' : `The last row has ${blank} labels left blank.`) : null,
      ];
    } else {
      const next = nextStart(n, lay, start);
      info = [
        h('p', null, h('b', null, n), n === 1 ? ' label' : ' labels', ' on ', h('b', null, pages), pages === 1 ? ' A4 sheet' : ' A4 sheets', ' (',
          lay.perPage, ' on a sheet: ', lay.cols, ' across × ', lay.rows, ' down, ', lay.w, ' × ', lay.h, ' mm).'),
        sheetChoice(lay),
        n && next ? h('p', { class: 'help', 'data-next': String(next) }, `The last sheet has ${lay.perPage - next + 1} labels left. Next time choose "Partly used sheet" and start at label ${next}.`) : null,
        problem ? h('p', { class: 'error small', role: 'alert' }, problem) : null,
      ];
    }
    const go = () => print(codes, lay, { start });
    put(printBox,
      h('h2', null, 'Print'),
      field('Print on', mode),
      info,
      h('div', { class: 'row gap wrap' },
        h('button', { class: 'btn primary', disabled: !n || !!problem, onclick: go }, icon('print'), 'Print labels'),
        h('button', { class: 'btn', disabled: !n || !!problem, onclick: () => preview(codes, lay, start) }, 'Preview')),
      a4 ? a4Tips() : rollTips(lay),
      can('settings') ? (a4 ? alignA4Box(lay) : alignBox(lay)) : null);
  }

  /** New sheet, or a partly used one: tap the first free label on the little sheet (or type its number). */
  function sheetChoice(lay) {
    const num = h('input', { class: 'input num-in', type: 'number', min: 1, max: lay.perPage, value: startAt, inputmode: 'numeric',
      'aria-label': 'Start at label', disabled: !usedSheet,
      onchange: (e) => { startAt = Math.max(1, Math.min(lay.perPage, Math.floor(Number(e.target.value) || 1))); drawPrint(); } });
    const grid = h('div', { class: 'sheet-pick', style: `grid-template-columns: repeat(${lay.cols}, 1fr)`, role: 'group', 'aria-label': 'Labels on the sheet' },
      Array.from({ length: lay.perPage }, (_, i) => h('button', {
        type: 'button', class: (i + 1 < startAt ? 'gone' : '') + (i + 1 === startAt ? ' on' : ''),
        'aria-label': 'Start at label ' + (i + 1), 'aria-pressed': i + 1 === startAt ? 'true' : 'false',
        onclick: () => { startAt = i + 1; drawPrint(); },
      }, String(i + 1))));
    const radio = (v, label, help) => h('label', { class: 'choice' },
      h('input', { type: 'radio', name: 'a4sheet', value: v, checked: usedSheet === (v === 'used'),
        onchange: () => { usedSheet = v === 'used'; drawPrint(); } }),
      h('span', null, h('b', null, label), h('div', { class: 'small muted' }, help)));
    return h('div', { class: 'choices a4-choice' },
      radio('new', 'New sheet', 'Printing starts at label 1, the top left.'),
      radio('used', 'Partly used sheet', 'Some labels are already peeled off: printing starts at the label you choose, and the ones before it stay empty.'),
      usedSheet ? h('div', { class: 'start-pick' },
        field('Start at label', num),
        h('p', { class: 'small muted' }, 'Or tap the first free label (label 1 is the top left, then along the row):'),
        grid) : null);
  }

  function rollTips(lay) {
    return h('div', { class: 'tips' },
      h('b', null, 'Print from the computer the TSC printer is plugged into. In the print window choose:'),
      h('ul', null, h('li', null, 'Printer: TSC TE244'),
        h('li', null, `Paper size: the STOCKSHELF label size (${lay.pageW} × ${lay.pageH} mm), under More settings`),
        h('li', null, 'Scale: Default or 100, not "Fit to page"'),
        h('li', null, 'Margins: None'), h('li', null, 'Headers and footers: off')),
      h('p', { class: 'small muted' }, 'The setup guide shows how to make the label size in the printer settings once.'));
  }

  function a4Tips() {
    return h('div', { class: 'tips' },
      h('b', null, 'Put one sticker sheet in the printer, label side up. In the print window choose:'),
      h('ul', null, h('li', null, 'Printer: your normal printer (for example Epson L3101)'),
        h('li', null, 'Paper size: A4, under More settings'),
        h('li', null, 'Scale: Default or 100, not "Fit to page"'),
        h('li', null, 'Margins: None'), h('li', null, 'Headers and footers: off')),
      h('p', { class: 'small muted' }, 'On an ink printer let the sheet dry for a few minutes before peeling. The first time, print a test sheet on plain paper and hold it over a sticker sheet against the light (Admin, below).'));
  }

  function preview(codes, lay, start) {
    const pages = sheets(codes, lay, { outline: true, start });
    const shown = pages.slice(0, lay.kind === 'a4' ? 2 : 6);
    const more = pages.length - shown.length;
    const wrap = h('div', { class: 'preview-wrap ' + (lay.kind === 'a4' ? 'a4' : 'roll') }, shown,
      more ? h('p', { class: 'muted' }, lay.kind === 'a4' ? `…and ${more} more sheet(s).` : `…and ${more} more row(s).`) : null);
    dialog(lay.kind === 'a4' ? 'Preview (half size)' : 'Preview (real size)', wrap);
  }

  /** The Admin form for one kind of label: fields, a test print and Save. */
  function settingsForm(keys, current, makeLayout, opts) {
    const vals = {};
    const err = h('p', { class: 'error small', role: 'alert' });
    const check = () => { const pr = opts.problem ? opts.problem(makeLayout(vals)) : ''; err.textContent = pr; return !pr; };
    const inputs = keys.map(([k, label, step]) => {
      const cur = S.me.settings[k] !== undefined && S.me.settings[k] !== '' ? S.me.settings[k] : current(k);
      vals[k] = cur;
      return field(label + (k.endsWith('mm') ? ' (mm)' : ''), h('input', { class: 'input', type: 'number', step: step || '0.25',
        value: cur, inputmode: 'decimal', oninput: (e) => { vals[k] = e.target.value; check(); } }));
    });
    const sample = (catalog.sizes.find((x) => x.onWebsite) || catalog.sizes[0] || {}).code;
    check();
    return h('details', { class: 'align' + (opts.cls ? ' ' + opts.cls : '') },
      h('summary', null, opts.title),
      h('p', { class: 'help' }, opts.help),
      h('div', { class: 'align-grid' }, inputs),
      err,
      h('div', { class: 'row gap wrap' },
        h('button', { class: 'btn', onclick: () => { if (check()) print([], makeLayout(vals), { test: true, sample }); } }, opts.testLabel),
        h('button', { class: 'btn primary', onclick: async () => {
          if (!check()) return;
          try {
            S.me.settings = await call('settingsSave', { values: vals });
            toast(opts.saved, 'ok');
            drawPrint();
          } catch (e) {
            toast(/cannot be changed here/.test(e.message) ? 'The sheet needs the new STOCKSHELF code first (setup guide steps 1, 2, 4, 6 and 7).' : e.message, 'error');
          }
        } }, 'Save')));
  }

  function alignBox(lay) {
    const keys = [['Label width mm', 'Label width'], ['Label height mm', 'Label height'], ['Labels across', 'Labels across', '1'],
      ['Label gap mm', 'Gap between labels'], ['Roll width mm', 'Backing paper width'],
      ['Label move right mm', 'Move right (− for left)'], ['Label move down mm', 'Move down (− for up)']];
    return settingsForm(keys, (k) => layoutValue(lay, k), (v) => layout({ ...S.me.settings, ...v }), {
      title: 'Label size and alignment (Admin)',
      help: 'Print a test row first. Each label shows a box, its number and a sample barcode. If the box is cut off, or sits closer to one side, change "Move right" or "Move down" by the gap you see (in millimetres), print again, then save. Try scanning the sample barcode with a phone.',
      testLabel: 'Print test row', saved: 'Label settings saved for everyone.',
    });
  }

  function alignA4Box(lay) {
    const labels = {
      'A4 labels across': ['Labels across', '1'], 'A4 labels down': ['Labels down', '1'],
      'A4 label width mm': ['Label width'], 'A4 label height mm': ['Label height'],
      'A4 gap across mm': ['Gap between labels across'], 'A4 gap down mm': ['Gap between rows'],
      'A4 top margin mm': ['Top edge of the page to the first label'], 'A4 left margin mm': ['Left edge of the page to the first label'],
    };
    const keys = A4_KEYS.map((k) => [k, labels[k][0], labels[k][1] || '0.05']);
    return settingsForm(keys, (k) => a4Value(lay, k), (v) => a4Layout({ ...S.me.settings, ...v }), {
      cls: 'a4', problem: a4Problem,
      title: 'A4 sheet size and alignment (Admin)',
      help: 'Type the numbers from the sticker pack: labels across and down, and the size of one label. Then print a test sheet on plain paper and hold it over a sticker sheet against the light. If the boxes sit lower or to the right of the stickers, make the top or left edge smaller by that many millimetres (bigger if they sit higher or to the left), print again, then save. Try scanning a sample barcode with a phone.',
      testLabel: 'Print test sheet', saved: 'A4 sheet settings saved for everyone.',
    });
  }

  drawList();
  return () => { S.codeHandler = null; };
}

