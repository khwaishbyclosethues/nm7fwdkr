// Bills: shipping bills to print and tuck into parcels, 2 on each A4 page (landscape), in the same look as the
// bills made before STOCKSHELF. Making a bill changes no stock, and nothing is saved: the bills stay on this
// screen only until they are printed or saved as a PDF.
import { h, put, clear, icon, toast, beep, money, uuid, shopifyImg, designNo, debounce, dialog } from '../ui.js';
import { catalog, call } from '../api.js';
import { S } from '../state.js';
import { KeyTiming } from '../scanner.js';
import { parseBills } from '../billtext.js';
import { field, seg } from './scan.js';

const BRAND = { ig: '@khwaishclosethues', thanks: 'Thank you for shopping with us!', web: 'www.thekhwaish.in' };

// The batch is kept in memory only, for the person signed in; it is gone when the page is closed.
const B = { owner: '', bills: [], setup: null, open: null, mode: 'paste', paste: '', q: '', found: null, more: false };

window.addEventListener('beforeunload', (e) => {
  if (B.bills.length) { e.preventDefault(); e.returnValue = ''; }
});

/** Forgets the batch (on sign-out). */
export function dropBills() {
  Object.assign(B, { owner: '', bills: [], open: null, paste: '', q: '', found: null, more: false });
}

/** The REF number, sender or 24 SP list changed: ask the backend again when Bills opens. */
export function billSetupChanged() {
  B.setup = null;
}

function newBill(x = {}) {
  return {
    id: uuid(), name: x.name || '', address: x.address || '', pin: x.pin || '', phone: x.phone || '',
    pay: x.pay || '', amount: x.amount ? String(x.amount) : '', tracking: x.tracking || '', sp24: x.sp24 === true ? true : null,
    lines: (x.lines || []).map((l) => ({ design: l.design || '', size: l.size || '', qty: Math.max(1, Number(l.qty) || 1) })),
    order: x.order || '', from: x.from || '',
  };
}

function onList(pin) {
  return !!(B.setup && pin && B.setup.sp24Set && B.setup.sp24Set.has(pin));
}

function sp24Of(b) {
  return b.sp24 === null ? onList(b.pin) : b.sp24;
}

/** The address as it prints: as typed, with the pincode added when it is not in it. */
function addressText(b) {
  const a = b.address.trim();
  return b.pin && !a.replace(/\s/g, '').includes(b.pin) ? (a ? a + '\n' : '') + 'Pincode: ' + b.pin : a;
}

function problems(b) {
  const must = [], check = [];
  if (!b.name.trim()) must.push('no name');
  if (!b.address.trim()) must.push('no address');
  if (!b.pay) must.push('pick Prepaid or COD');
  if (b.pay === 'COD' && !(Number(b.amount) > 0)) must.push('no COD amount');
  if (!/^[1-9]\d{5}$/.test(b.pin)) check.push('no pincode');
  if (!b.phone.trim()) check.push('no phone');
  if (b.pay === 'COD' && !b.tracking.trim()) check.push('no India Post number');
  if (!b.lines.length) check.push('no pieces');
  if (b.fits === false) check.push('too long for one bill');
  return { must, check };
}

/* ------------------------------------------------------------------ one bill, as it prints */

export function billLabel(b, setup, fit = '') {
  const cod = b.pay === 'COD';
  const lines = b.lines.filter((l) => l.design.trim() || l.size.trim());
  const pieces = lines.reduce((t, l) => t + (Number(l.qty) || 0), 0);
  return h('div', { class: 'sb-label' + (fit ? ' ' + fit : '') },
    h('div', { class: 'sb-header' },
      h('div', { class: 'sb-title' }, 'Shipping label'),
      h('div', { class: 'sb-header-right' },
        h('div', { class: 'sb-badges' }, sp24Of(b) ? h('span', { class: 'sb-ref' }, '24 SP') : null,
          setup.ref ? h('span', { class: 'sb-ref' }, 'REF: ' + setup.ref) : null),
        cod && b.tracking.trim() ? h('span', { class: 'sb-barcode' }, b.tracking.trim().toUpperCase()) : null)),
    h('div', { class: 'sb-to' },
      h('div', { class: 'sb-section-title' }, 'Deliver to:'),
      h('div', { class: 'sb-name' }, b.name.trim()),
      h('div', { class: 'sb-address' }, addressText(b)),
      b.phone.trim() ? h('div', { class: 'sb-contact' }, 'Mob: ' + b.phone.trim()) : null,
      cod ? h('div', { class: 'sb-cod' }, 'CASH ON DELIVERY (COD): ' + money(Number(b.amount) || 0)) : null,
      lines.length ? h('div', { class: 'sb-items' },
        h('div', { class: 'sb-section-title' }, 'Items:'),
        h('table', null,
          h('colgroup', null, h('col', { class: 'sb-col-n' }), h('col'), h('col', { class: 'sb-col-size' }), h('col', { class: 'sb-col-qty' })),
          h('thead', null, h('tr', null, h('th', { class: 'sb-n' }, '#'), h('th', null, 'Item'), h('th', { class: 'sb-c' }, 'Size'), h('th', { class: 'sb-c' }, 'Qty'))),
          h('tbody', null, lines.map((l, i) => h('tr', null,
            h('td', { class: 'sb-n' }, i + 1),
            h('td', null, l.design.trim()),
            h('td', { class: 'sb-c' }, l.size.trim() ? h('span', { class: 'sb-size' }, l.size.trim()) : '–'),
            h('td', { class: 'sb-c sb-q' }, l.qty))))),
        h('div', { class: 'sb-total' }, 'Total pieces: ', h('span', null, pieces))) : null),
    h('div', { class: 'sb-brand' },
      h('div', { class: 'sb-brand-row' }, h('span', null, 'IG: ' + BRAND.ig), h('span', null, BRAND.thanks + ' ♥')),
      h('div', { class: 'sb-brand-web' }, 'Shop from our website - ' + BRAND.web)),
    h('div', { class: 'sb-from' },
      h('div', { class: 'sb-section-title' }, 'From / Sender:'),
      h('div', { class: 'sb-from-title' }, setup.sender.name),
      h('div', { class: 'sb-from-addr' }, setup.sender.address, h('br'), 'Contact: ' + setup.sender.phone)));
}

// The rows of pieces: roomy on a Prepaid bill, closer on a COD bill (as in the shop's sample), and closer still
// when there are many pieces or a long address.
const FITS = ['', 'compact', 'tight'];

/** Picks the roomiest look in which everything fits inside the bill's border (b.fit), and says whether one does (b.fits). */
function fit(b) {
  b.fit = '';
  b.fits = true;
  if (!B.setup) return;
  let box = document.getElementById('sb-measure');
  if (!box) { box = h('div', { id: 'sb-measure', 'aria-hidden': 'true' }); document.body.appendChild(box); }
  for (const f of b.pay === 'COD' ? FITS.slice(1) : FITS) {
    const el = billLabel(b, B.setup, f);
    put(box, el);
    const ok = el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
    clear(box);
    b.fit = f;
    if (ok) return;
  }
  b.fits = false;
}

/** All the bills, 2 on each A4 page, then the browser's print window (which also saves a PDF). */
function printBills(list) {
  let area = document.getElementById('print-area');
  if (!area) { area = h('div', { id: 'print-area', 'aria-hidden': 'true' }); document.body.appendChild(area); }
  let size = document.getElementById('print-page-size');
  if (!size) { size = h('style', { id: 'print-page-size' }); document.head.appendChild(size); }
  size.textContent = '@media print { @page { size: A4 landscape; margin: 0; } }';
  clear(area);
  for (let i = 0; i < list.length; i += 2) area.appendChild(h('div', { class: 'sb-page' }, list.slice(i, i + 2).map((b) => billLabel(b, B.setup, b.fit))));
  const title = document.title;
  const d = new Date();
  document.title = 'Shipping bills ' + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') +
    ' (' + list.length + ')'; // the PDF's file name
  const done = () => { clear(area); size.textContent = ''; document.title = title; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => window.print(), 50);
}

function shortDate(d) {
  if (!d) return '';
  const x = new Date(d + 'T00:00:00');
  return isNaN(x) ? d : x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function payText(x) {
  return x.pay === 'COD' ? 'COD ' + money(Number(x.amount) || 0) : x.pay === 'Prepaid' ? 'Prepaid' : 'Payment not known';
}

/* ------------------------------------------------------------------ the screen */

export function renderBills(view) {
  if (B.owner !== S.me.email) { dropBills(); B.owner = S.me.email; }
  const idle = () => toast('Open a bill first (tap it in the list), then scan its pieces.', 'error');
  S.codeHandler = idle;
  const left = h('div', { class: 'scan-left' });
  const batchBox = h('section', { class: 'card' });
  put(view, h('div', { class: 'scan-grid' }, left, h('div', { class: 'scan-right' }, batchBox)));

  if (!B.setup) {
    put(left, h('section', { class: 'card' }, h('p', { class: 'muted' }, 'Loading…')));
    call('billSetup').then((s) => { s.sp24Set = new Set(s.sp24); B.setup = s; B.bills.forEach(fit); drawLeft(); drawBatch(); })
      .catch((e) => put(left, h('section', { class: 'card' }, h('p', { class: 'error' }, e.message))));
  }

  /* ---------------------------------------------------------------- left: add bills, or the bill being checked */

  function drawLeft() {
    if (!B.setup) return;
    const b = B.bills.find((x) => x.id === B.open);
    if (b) drawEdit(b);
    else { B.open = null; drawAdd(); }
  }

  function drawAdd() {
    const box = h('section', { class: 'card' });
    put(left, box);
    put(box,
      h('h2', null, 'Shipping bills'),
      h('p', { class: 'help' }, 'Bills to tuck into parcels: A4 landscape, 2 on each page. Making a bill changes no stock, and nothing is saved: ' +
        'print the bills or save them as a PDF before you leave this screen.'),
      seg(['paste', 'find', 'type'], B.mode, (v) => { B.mode = v; drawAdd(); }, ['Paste', 'Search', 'Type in']),
      B.mode === 'paste' ? pasteForm() : B.mode === 'find' ? findForm() : typeForm());
  }

  function pasteForm() {
    const ta = h('textarea', { class: 'input sb-paste', rows: 10, value: B.paste, spellcheck: 'false', 'aria-label': 'Customer details',
      placeholder: 'Riya Sharma\nFlat 12, Rose Apartments\nNear City Mall\nPune - Maharashtra\n411001\nPh - 9800000000\ncod 2599\nbarcode EZ123456789IN\n\nNext customer…',
      oninput: (e) => { B.paste = e.target.value; } });
    return h('div', { class: 'sb-form' },
      h('p', { class: 'help' }, 'Paste one customer after another, with an empty line between them: the name first, then the address with the pincode, ' +
        'then the phone number. STOCKSHELF finds the name, address, pincode, phone, COD amount and India Post number by itself. ' +
        'Add a line "cod 2599" for cash on delivery; with no cod line the bill is Prepaid. Add "barcode EZ123456789IN" if you have the India Post number. ' +
        'You can paste as many customers as you like at once.'),
      ta,
      h('button', { class: 'btn primary', onclick: () => {
        const found = parseBills(ta.value);
        if (!found.length) { toast('Nothing to make a bill from. Paste the name, address and phone.', 'error'); return; }
        found.forEach((x) => addBill(newBill(Object.assign(x, { from: 'Pasted' + (x.order ? ' ' + x.order : '') }))));
        B.paste = '';
        drawAdd();
        drawBatch();
        const need = found.length - B.bills.slice(-found.length).filter((x) => !problems(x).must.length).length;
        toast(found.length + (found.length === 1 ? ' bill' : ' bills') + ' made' + (need ? '; ' + need + ' need a look (in red)' : '') +
          '. Add the pieces to each one.', need ? 'error' : 'ok');
      } }, icon('plus'), 'Make bills'));
  }

  function findForm() {
    if (!B.setup.barcode) return h('p', { class: 'help' }, 'The Barcode COD sheet is not linked yet. An Admin adds it in Admin → Online orders.');
    const input = h('input', { class: 'input search', type: 'search', value: B.q, placeholder: 'Name, phone or order number (KH#6084)',
      autocomplete: 'off', 'aria-label': 'Find a customer', enterkeyhint: 'search',
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } }, oninput: (e) => { B.q = e.target.value; } });
    const results = h('div', null);
    async function run() {
      const q = input.value.trim();
      if (!q) return;
      B.q = q;
      put(results, h('p', { class: 'muted' }, 'Looking in the Barcode sheet…'));
      try {
        const r = await call('billFind', { q });
        B.found = r.results;
        B.more = r.more;
      } catch (e) { B.found = null; put(results, h('p', { class: 'error' }, e.message)); return; }
      drawFound(results);
    }
    drawFound(results);
    return h('div', { class: 'sb-form' },
      h('p', { class: 'help' }, 'Looks in the Barcode COD sheet\'s website orders and WhatsApp / IG orders, and fills in the bill: address, phone, ' +
        'payment and pieces, and the India Post number when the parcel is booked already. Nothing is kept.'),
      h('div', { class: 'row gap code-row' }, input, h('button', { class: 'btn primary', onclick: run }, icon('search'), 'Find')),
      results);
  }

  function drawFound(box) {
    if (!B.found) { put(box); return; }
    if (!B.found.length) { put(box, h('p', { class: 'muted' }, 'No one with that name, phone or order number in the recent orders.')); return; }
    put(box, h('ul', { class: 'sb-found' }, B.found.map((r) => {
      const have = B.bills.some((b) => (r.order && b.order === r.order) || (b.name.trim().toLowerCase() === r.name.toLowerCase() && b.pin === r.pin));
      return h('li', null,
        h('div', { class: 'grow' },
          h('div', null, h('b', null, r.name), ' ', h('span', { class: 'small muted' }, [r.source, r.order, shortDate(r.date)].filter(Boolean).join(' · '))),
          h('div', { class: 'small ellipsis' }, r.address.split('\n')[0], r.pin ? ' · ' + r.pin : ''),
          h('div', { class: 'small' }, h('span', { class: r.pay ? '' : 'warnc' }, payText(r)), r.status ? h('span', { class: 'warnc' }, ' · ' + r.status) : null,
            r.tracking ? h('span', { class: 'mono' }, ' · ' + r.tracking) : null,
            r.lines.length ? ' · ' + r.lines.map((l) => l.design + (l.size ? ' ' + l.size : '') + (l.qty > 1 ? ' ×' + l.qty : '')).join(', ') : '')),
        h('button', { class: 'btn small' + (have ? '' : ' primary'), onclick: () => {
          addBill(newBill(Object.assign({}, r, { from: r.source + (r.order ? ' ' + r.order : '') })));
          toast('Bill for ' + r.name + ' added.', 'ok');
          drawFound(box);
          drawBatch();
        } }, have ? 'Add again' : 'Add'));
    })), B.more ? h('p', { class: 'small muted' }, 'Showing the 15 newest. Type more of the name to find older ones.') : null);
  }

  function typeForm() {
    return h('div', { class: 'sb-form' },
      h('p', { class: 'help' }, 'An empty bill to fill in yourself.'),
      h('button', { class: 'btn primary', onclick: () => { const b = newBill({ from: 'Typed' }); addBill(b); openBill(b.id); } }, icon('plus'), 'New empty bill'));
  }

  function addBill(b) {
    fit(b);
    B.bills.push(b);
  }

  function openBill(id) {
    B.open = id;
    drawLeft();
    drawBatch();
    left.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  /* ---------------------------------------------------------------- checking and changing one bill */

  function drawEdit(b) {
    const i = B.bills.indexOf(b);
    const preview = h('div', { class: 'sb-preview' });
    const spBox = h('div', { class: 'sb-sp' });
    const changed = () => { fit(b); put(preview, billLabel(b, B.setup, b.fit)); drawSp(); drawBatch(); };
    const text = (key, attrs) => h(attrs && attrs.rows ? 'textarea' : 'input', Object.assign({ class: 'input', value: b[key], autocomplete: 'off',
      oninput: (e) => { b[key] = e.target.value; changed(); } }, attrs || {}));

    function drawSp() {
      const auto = onList(b.pin);
      put(spBox, h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: sp24Of(b),
        onchange: (e) => { b.sp24 = e.target.checked === auto ? null : e.target.checked; changed(); } }), ' Print the 24 SP badge'),
      h('div', { class: 'small muted' }, !/^[1-9]\d{5}$/.test(b.pin) ? 'Shown by itself when the pincode is on the 24 SP list.'
        : auto ? 'This pincode is on the 24 SP list.' : 'This pincode is not on the 24 SP list' + (B.setup.sp24.length ? '.' : ' (the list is empty: an Admin adds it in Admin).')));
    }

    const linesBox = h('div', null);
    function drawLines() {
      put(linesBox, b.lines.length ? h('ul', { class: 'sb-lines' }, b.lines.map((l, j) => h('li', { class: 'sb-line' },
        h('input', { class: 'input', value: l.design, placeholder: 'Design', 'aria-label': 'Design', oninput: (e) => { l.design = e.target.value; changed(); } }),
        h('input', { class: 'input', value: l.size, placeholder: 'Size', 'aria-label': 'Size', oninput: (e) => { l.size = e.target.value; changed(); } }),
        h('div', { class: 'stepper' },
          h('button', { class: 'btn small', 'aria-label': 'One less', onclick: () => { l.qty = Math.max(1, l.qty - 1); drawLines(); changed(); } }, '−'),
          h('span', { class: 'qty' }, l.qty),
          h('button', { class: 'btn small', 'aria-label': 'One more', onclick: () => { l.qty = Math.min(99, l.qty + 1); drawLines(); changed(); } }, '+')),
        h('button', { class: 'btn ghost icon-btn', title: 'Take off the bill', 'aria-label': 'Take off the bill',
          onclick: () => { b.lines.splice(j, 1); drawLines(); changed(); } }, icon('close')))))
        : h('p', { class: 'small muted' }, 'No pieces yet. Scan the stickers, type a code, or find the designs below.'));
    }

    const results = h('div', { class: 'pick-results' });
    let q = '';
    function addPiece(design, size) {
      const same = b.lines.find((l) => l.design === design && l.size === size);
      if (same) same.qty = Math.min(99, same.qty + 1);
      else b.lines.push({ design, size, qty: 1 });
      drawLines();
      drawResults();
      changed();
    }
    function designName(s) {
      const d = s.design || {};
      const title = d.title || '';
      return title + (s.colour && !title.toLowerCase().includes(String(s.colour).toLowerCase()) ? ' - ' + s.colour : '');
    }
    function drawResults() {
      if (!q.trim()) { put(results); return; }
      const found = catalog.search(q, 30).slice(0, 8);
      put(results, found.length ? found.map((d) => h('div', { class: 'pick' },
        d.image ? h('img', { src: shopifyImg(d.image, 120), alt: '', loading: 'lazy' }) : h('div', { class: 'thumb-empty' }),
        h('div', { class: 'grow' },
          h('div', { class: 'ellipsis' }, designNo(d.no), ' ', d.title),
          h('div', { class: 'row gap wrap' }, d.sizes.map((s) => {
            const on = b.lines.find((l) => l.design === designName(s) && l.size === (s.size || ''));
            return h('button', { class: 'chip' + (on ? ' on' : ''), title: s.code, onclick: () => addPiece(designName(s), s.size || '') },
              [s.colour, s.size].filter(Boolean).join(' ') || 'One size', on ? ' ✓' + (on.qty > 1 ? on.qty : '') : null);
          })))))
        : h('p', { class: 'small muted' }, 'No design found.'));
    }
    const search = h('input', { class: 'input search', type: 'search', placeholder: 'Find by design no. or name', 'aria-label': 'Find a design',
      oninput: debounce((e) => { q = e.target.value; drawResults(); }, 150) });
    const codeInput = h('input', { class: 'input mono code-input', placeholder: 'Scan or type a code', autocomplete: 'off', autocapitalize: 'characters',
      spellcheck: 'false', enterkeyhint: 'go', 'aria-label': 'Code' });
    const timing = new KeyTiming();
    const addCode = (code) => {
      const s = catalog.find(code);
      if (!s) { beep(false); toast('No size has the code ' + String(code).toUpperCase() + '.', 'error'); return; }
      beep(true);
      addPiece(designName(s), s.size || '');
    };
    codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); const v = codeInput.value.trim(); codeInput.value = ''; if (v) addCode(v); timing.reset(); } else if (e.key.length === 1) timing.key();
    });
    S.codeHandler = (code) => addCode(code);

    const box = h('section', { class: 'card sb-edit' });
    put(left, box);
    put(box,
      h('div', { class: 'row between wrap gap' }, h('h2', null, 'Bill ' + (i + 1) + ' of ' + B.bills.length),
        h('button', { class: 'btn primary', onclick: closeEdit }, icon('check'), 'Done')),
      b.from ? h('p', { class: 'small muted' }, 'From: ' + b.from) : null,
      field('Name', text('name', { maxlength: 80, 'aria-label': 'Name' })),
      field('Address (prints line by line, as typed)', text('address', { rows: 4, maxlength: 400, 'aria-label': 'Address' })),
      field('Pincode', text('pin', { inputmode: 'numeric', maxlength: 6, class: 'input num-in', 'aria-label': 'Pincode' })),
      spBox,
      field('Phone', text('phone', { type: 'tel', maxlength: 40, 'aria-label': 'Phone' })),
      field('Payment', seg(['Prepaid', 'COD'], b.pay, (v) => { b.pay = v; fit(b); drawEdit(b); drawBatch(); }, ['Prepaid', 'Cash on delivery'])),
      b.pay === 'COD' ? [
        field('COD amount to collect ₹', text('amount', { type: 'number', min: 1, inputmode: 'numeric', class: 'input num-in', 'aria-label': 'COD amount' })),
        field('India Post number (optional)', text('tracking', { class: 'input mono', placeholder: 'EZ123456789IN', maxlength: 13,
          autocapitalize: 'characters', spellcheck: 'false', 'aria-label': 'India Post number' }))] : null,
      h('h3', null, 'Pieces'),
      linesBox,
      h('div', { class: 'row gap code-row' }, codeInput,
        h('button', { class: 'btn', onclick: () => { const v = codeInput.value.trim(); codeInput.value = ''; if (v) addCode(v); } }, 'Add')),
      search, results,
      h('button', { class: 'btn ghost small', onclick: () => { b.lines.push({ design: '', size: '', qty: 1 }); drawLines(); changed(); } }, icon('plus'), 'Type a piece by hand'),
      h('h3', null, 'How it prints'),
      preview,
      h('div', { class: 'row gap wrap sb-edit-end' },
        i > 0 ? h('button', { class: 'btn', onclick: () => openBill(B.bills[i - 1].id) }, icon('back'), 'Previous') : null,
        i < B.bills.length - 1 ? h('button', { class: 'btn', onclick: () => openBill(B.bills[i + 1].id) }, 'Next', icon('back', 'flip')) : null,
        h('button', { class: 'btn danger', onclick: () => removeBill(b) }, icon('close'), 'Remove this bill')));
    drawSp();
    drawLines();
    put(preview, billLabel(b, B.setup, b.fit));
  }

  function closeEdit() {
    S.codeHandler = idle;
    B.open = null;
    drawLeft();
    drawBatch();
  }

  async function removeBill(b) {
    const ok = await dialog('Remove this bill?', h('p', null, 'The bill for ' + (b.name || 'this customer') + ' comes out of the batch.'),
      [{ label: 'Remove', value: true, kind: 'danger' }, { label: 'Keep', value: false }]);
    if (!ok) return;
    B.bills.splice(B.bills.indexOf(b), 1);
    if (B.open === b.id) { S.codeHandler = idle; B.open = null; }
    drawLeft();
    drawBatch();
  }

  /* ---------------------------------------------------------------- right: the batch */

  function drawBatch() {
    const n = B.bills.length;
    const pages = Math.ceil(n / 2);
    put(batchBox,
      h('h2', null, n ? n + (n === 1 ? ' bill' : ' bills') + ' · ' + pages + (pages === 1 ? ' page' : ' pages') : 'No bills yet'),
      n ? h('ol', { class: 'sb-batch' }, B.bills.map((b, i) => {
        const p = problems(b);
        return h('li', null,
          h('button', { class: 'sb-row' + (b.id === B.open ? ' on' : ''), onclick: () => openBill(b.id) },
            h('div', { class: 'ellipsis' }, h('span', { class: 'sb-no' }, i + 1), h('b', null, b.name || '(no name)'),
              b.pay ? h('span', { class: 'sb-tag' + (b.pay === 'COD' ? ' cod' : '') }, b.pay === 'COD' ? 'COD ' + money(Number(b.amount) || 0) : 'Prepaid') : null,
              sp24Of(b) ? h('span', { class: 'sb-tag' }, '24 SP') : null),
            h('div', { class: 'small muted ellipsis' }, b.pin || 'no pincode', ' · ',
              b.lines.length ? b.lines.reduce((t, l) => t + l.qty, 0) + (b.lines.reduce((t, l) => t + l.qty, 0) === 1 ? ' piece' : ' pieces') : 'no pieces'),
            p.must.length ? h('div', { class: 'small error' }, icon('warn'), ' ', p.must.join(' · ')) : null,
            p.check.length ? h('div', { class: 'small warnc' }, p.check.join(' · ')) : null),
          h('button', { class: 'btn ghost icon-btn', title: 'Remove', 'aria-label': 'Remove bill ' + (i + 1), onclick: () => removeBill(b) }, icon('close')));
      })) : h('p', { class: 'muted' }, 'The bills you make appear here. Tap one to check it, add its pieces or change it.'),
      n ? [
        h('button', { class: 'btn primary big', onclick: printAll }, icon('print'), 'Print / save as PDF'),
        h('p', { class: 'help' }, 'In the print window, pick "Save as PDF" to download the file, or your printer to print it. A4 paper, landscape, ' +
          'no margins, 2 bills on each page.'),
        h('button', { class: 'btn ghost small', onclick: async () => {
          const ok = await dialog('Clear all bills?', h('p', null, 'All ' + n + ' bills come off this screen. Print or save them first.'),
            [{ label: 'Clear all', value: true, kind: 'danger' }, { label: 'Keep them', value: false }]);
          if (ok) { B.bills = []; S.codeHandler = idle; B.open = null; drawLeft(); drawBatch(); }
        } }, 'Clear all')] : null);
  }

  async function printAll() {
    if (!B.setup) return;
    const bad = B.bills.findIndex((b) => problems(b).must.length);
    if (bad >= 0) {
      toast('Bill ' + (bad + 1) + ' is not ready: ' + problems(B.bills[bad]).must.join(', ') + '.', 'error');
      openBill(B.bills[bad].id);
      return;
    }
    const warn = B.bills.map((b, i) => [i, problems(b).check]).filter((x) => x[1].length);
    if (warn.length) {
      const ok = await dialog('Print anyway?', h('div', null, h('ul', { class: 'small' }, warn.slice(0, 12).map(([i, c]) =>
        h('li', null, 'Bill ' + (i + 1) + ' (' + (B.bills[i].name || 'no name') + '): ' + c.join(', ')))),
      warn.length > 12 ? h('p', { class: 'small muted' }, 'and ' + (warn.length - 12) + ' more.') : null),
      [{ label: 'Print', value: true, kind: 'primary' }, { label: 'Go back', value: false }]);
      if (!ok) return;
    }
    printBills(B.bills);
  }

  drawLeft();
  drawBatch();
  return () => { S.codeHandler = null; };
}
