// Exhibition sale (under Scan): scan pieces into a bill, pick how the customer paid, save. Each piece comes
// off the place picked (CP Tank or Kolkata) and off the website, like a shop sale.
import { h, put, add, icon, toast, beep, dialog, money, uuid, shopifyImg, designNo } from '../ui.js';
import { catalog, call } from '../api.js';
import { CameraScanner, KeyTiming } from '../scanner.js';
import { S, can, recall, remember } from '../state.js';
import { seg, field } from './scan.js';
import { dayName, creditCheck } from './credit.js';

const PAYMENTS = ['Cash', 'UPI', 'Card', 'Mixed'];

/** The switch at the top of the Scan tab. */
export function scanSwitch(cur) {
  if (!can('sell') || !S.me.actions.length) return null;
  return h('div', { class: 'tabs-inline' },
    h('a', { href: '#scan', class: cur === 'scan' ? 'on' : '' }, 'Stock changes'),
    h('a', { href: '#sell', class: cur === 'sell' ? 'on' : '' }, 'Exhibition sale'));
}

export function renderSell(view) {
  const saved = recall('sell', {});
  const st = {
    event: saved.event || '',
    place: S.me.locations.includes(saved.place) ? saved.place : S.me.locations[0],
    lines: recall('sellBill', []).filter((l) => catalog.find(l.code)), // a bill not saved yet survives a reload
    discount: '', creditCode: '', creditAmount: '', creditInfo: null, payment: '', note: '',
    day: '', data: null, saving: false, // no day: the server's today
  };
  const keep = () => remember('sell', { event: st.event, place: st.place });
  const keepBill = () => remember('sellBill', st.lines);

  const top = h('section', { class: 'card' });
  const camBox = h('section', { class: 'card cam-card' });
  const billBox = h('section', { class: 'card bill-card' });
  const dayBox = h('section', { class: 'card' });
  put(view, scanSwitch('sell'), h('div', { class: 'scan-grid' },
    h('div', { class: 'scan-left' }, top, camBox), h('div', { class: 'scan-right' }, billBox, dayBox)));

  /* ---------------------------------------------------------------- which exhibition, from where */

  function drawTop() {
    const names = (st.data && st.data.events) || [];
    put(top,
      h('h2', null, 'Exhibition sale'),
      field('Exhibition name', h('input', { class: 'input', value: st.event, list: 'sell-events', maxlength: 60, placeholder: 'e.g. Kolkata Winter Mela',
        autocomplete: 'off', oninput: (e) => { st.event = e.target.value; keep(); } })),
      h('datalist', { id: 'sell-events' }, names.map((n) => h('option', { value: n }))),
      field('Pieces come from', seg(S.me.locations, st.place, (v) => { st.place = v; keep(); drawTop(); drawBill(); })),
      h('p', { class: 'help' }, 'Each piece on a bill comes off ', h('b', null, st.place), ' and off the website when the bill is saved.'));
  }

  /* ---------------------------------------------------------------- camera and code box */

  let cam = null;
  const video = h('video', { class: 'cam-video', playsinline: true, muted: true });
  const camMsg = h('div', { class: 'cam-msg' }, 'Camera is off');
  const camBtn = h('button', { class: 'btn primary', onclick: () => (cam && cam.running ? camOff() : camOn()) }, icon('camera'), 'Start camera');
  const codeInput = h('input', { class: 'input mono code-input', placeholder: 'Type or scan a code', autocomplete: 'off',
    autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'go', 'aria-label': 'Code' });
  const timing = new KeyTiming();
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submitBox(); } else if (e.key.length === 1) timing.key();
  });
  function submitBox() {
    const v = codeInput.value.trim().toUpperCase();
    if (!v) return;
    const how = timing.wasScanner() ? 'scan' : 'typed';
    timing.reset();
    codeInput.value = '';
    onCode(v, how);
  }
  async function camOn() {
    camMsg.textContent = 'Starting camera…';
    try {
      cam = cam || new CameraScanner(video, (code, how) => onCode(code, how));
      await cam.start();
      camMsg.hidden = true;
      put(camBtn, icon('close'), 'Stop camera');
    } catch (e) {
      camMsg.textContent = e.message;
      toast(e.message, 'error');
    }
  }
  function camOff() {
    if (cam) cam.stop();
    camMsg.hidden = false;
    camMsg.textContent = 'Camera is off';
    put(camBtn, icon('camera'), 'Start camera');
  }
  const onVisible = () => { if (document.hidden) camOff(); };
  document.addEventListener('visibilitychange', onVisible);
  add(camBox,
    h('div', { class: 'cam' }, video, h('div', { class: 'cam-guide' }), camMsg),
    h('div', { class: 'row gap' }, camBtn),
    h('div', { class: 'row gap code-row' }, codeInput, h('button', { class: 'btn', onclick: submitBox }, 'Add')));

  function onCode(code, how) {
    const s = catalog.find(code);
    if (!s) { beep(false); toast('No size has the code ' + code + '.', 'error'); return; }
    beep(true);
    const same = st.lines.find((l) => l.code === s.code);
    if (same) { same.qty = Math.min(50, same.qty + 1); if (how !== 'scan') same.method = 'typed'; } else {
      st.lines.push({ code: s.code, qty: 1, price: s.price ? Math.round(Number(s.price)) : '', method: how === 'scan' ? 'scan' : 'typed' });
    }
    keepBill();
    drawBill();
  }
  S.codeHandler = onCode;

  /* ---------------------------------------------------------------- the bill */

  function sums() {
    const total = st.lines.reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.price) || 0), 0);
    const discount = Math.max(0, Math.min(total, Math.round(Number(st.discount) || 0)));
    const credit = st.creditCode.trim() ? Math.max(0, Math.min(total - discount, Math.round(Number(st.creditAmount) || 0))) : 0;
    return { total, discount, credit, pay: total - discount - credit, pieces: st.lines.reduce((a, l) => a + (Number(l.qty) || 0), 0) };
  }

  const totalsBox = h('div', { class: 'bill-totals' });
  function drawTotals() {
    const t = sums();
    put(totalsBox,
      h('div', { class: 'row between' }, h('span', null, t.pieces, t.pieces === 1 ? ' piece' : ' pieces'), h('span', null, money(t.total))),
      t.discount ? h('div', { class: 'row between muted' }, h('span', null, 'Discount'), h('span', null, '− ', money(t.discount))) : null,
      t.credit ? h('div', { class: 'row between muted' }, h('span', null, 'Credit note'), h('span', null, '− ', money(t.credit))) : null,
      h('div', { class: 'row between bill-pay' }, h('b', null, 'To pay'), h('b', null, money(t.pay))));
  }

  function lineRow(l, i) {
    const s = catalog.find(l.code);
    const d = (s && s.design) || {};
    const setQty = (n) => { l.qty = Math.max(1, Math.min(50, n)); keepBill(); drawBill(); };
    return h('li', { class: 'bill-line' },
      s && s.image ? h('img', { src: shopifyImg(s.image, 120), alt: '', loading: 'lazy' }) : h('div', { class: 'thumb-empty' }),
      h('div', { class: 'grow' },
        h('div', { class: 'ellipsis' }, d.no ? designNo(d.no) + ' ' : '', d.title || ''),
        h('div', { class: 'small muted' }, h('span', { class: 'mono' }, l.code), s && s.size ? ' · ' + s.size : '', s && s.colour ? ' · ' + s.colour : ''),
        h('div', { class: 'row gap wrap bill-line-edit' },
          h('div', { class: 'stepper' },
            h('button', { class: 'btn small', 'aria-label': 'One less', onclick: () => setQty(l.qty - 1) }, '−'),
            h('span', { class: 'qty' }, l.qty),
            h('button', { class: 'btn small', 'aria-label': 'One more', onclick: () => setQty(l.qty + 1) }, '+')),
          h('label', { class: 'price-in' }, '₹', h('input', { class: 'input', type: 'number', min: 0, inputmode: 'numeric', value: l.price,
            'aria-label': 'Price of one', oninput: (e) => { l.price = e.target.value; keepBill(); drawTotals(); } })))),
      h('button', { class: 'btn ghost icon-btn', title: 'Take off the bill', 'aria-label': 'Take off the bill',
        onclick: () => { st.lines.splice(i, 1); keepBill(); drawBill(); } }, icon('close')));
  }

  async function checkCredit() {
    st.creditInfo = await creditCheck(st.creditCode);
    if (st.creditInfo && !st.creditInfo.error) {
      const t = sums();
      st.creditAmount = String(Math.min(st.creditInfo.balance, t.total - t.discount));
    }
    drawBill();
  }

  function drawBill() {
    const t = sums();
    put(billBox,
      h('div', { class: 'row between' }, h('h2', null, 'Bill'),
        st.lines.length ? h('button', { class: 'btn small ghost', onclick: async () => {
          const ok = await dialog('Clear this bill?', h('p', null, 'The pieces are taken off this bill. Nothing has been saved yet.'),
            [{ label: 'Clear', value: true, kind: 'danger' }, { label: 'Keep', value: false }]);
          if (ok) { clearBill(); drawBill(); }
        } }, 'Clear') : null),
      st.lines.length ? h('ul', { class: 'bill-lines' }, st.lines.map(lineRow))
        : h('div', { class: 'empty' }, icon('scan', 'big'), h('p', null, 'Scan the stickers of the pieces the customer is buying. The price from the website is filled in; change it if needed.')),
      st.lines.length ? h('div', null,
        h('div', { class: 'row gap wrap' },
          field('Discount ₹ (optional)', h('input', { class: 'input', type: 'number', min: 0, inputmode: 'numeric', value: st.discount,
            oninput: (e) => { st.discount = e.target.value; drawTotals(); } })),
          can('credit') ? field('Credit note code (optional)', h('input', { class: 'input mono', value: st.creditCode, placeholder: 'CN-XXXXXX',
            autocapitalize: 'characters', autocomplete: 'off', onchange: (e) => { st.creditCode = e.target.value; checkCredit(); } })) : null),
        st.creditInfo ? h('p', { class: 'small ' + (st.creditInfo.error ? 'error' : 'ok') }, st.creditInfo.error || st.creditInfo.text) : null,
        st.creditCode.trim() && st.creditInfo && !st.creditInfo.error ? field('Use from the credit note ₹', h('input', { class: 'input', type: 'number', min: 1,
          inputmode: 'numeric', value: st.creditAmount, oninput: (e) => { st.creditAmount = e.target.value; drawTotals(); } })) : null,
        totalsBox,
        t.pay > 0 || !st.creditCode.trim() ? field('Paid by', seg(PAYMENTS, st.payment, (v) => { st.payment = v; drawBill(); })) : null,
        st.payment === 'Mixed' ? h('p', { class: 'help' }, 'Write in the note how it was split, for example "₹1,000 cash + ₹1,499 UPI".') : null,
        field('Note (optional)', h('input', { class: 'input', value: st.note, maxlength: 200, oninput: (e) => { st.note = e.target.value; } })),
        h('button', { class: 'btn primary big', disabled: st.saving, onclick: save }, st.saving ? 'Saving…' : 'Save bill · ' + money(t.pay))) : null);
    drawTotals();
  }

  function clearBill() {
    st.lines = []; st.discount = ''; st.creditCode = ''; st.creditAmount = ''; st.creditInfo = null; st.payment = ''; st.note = '';
    keepBill();
  }

  async function save() {
    const t = sums();
    if (!st.event.trim()) { toast('Write the exhibition name first.', 'error'); return; }
    if (st.lines.some((l) => l.price === '' || !(Number(l.price) >= 0))) { toast('Write the price of every piece.', 'error'); return; }
    if (t.pay > 0 && !st.payment) { toast('Pick how the customer paid.', 'error'); return; }
    if (st.creditCode.trim() && !(st.creditInfo && !st.creditInfo.error)) { toast('Check the credit note code, or clear it.', 'error'); return; }
    st.saving = true;
    drawBill();
    try {
      const r = await call('saleCreate', {
        event: st.event.trim(), place: st.place, payment: st.payment, discount: t.discount, note: st.note,
        creditCode: st.creditCode.trim(), creditAmount: t.credit, clientId: st.clientId || (st.clientId = uuid()),
        lines: st.lines.map((l) => ({ code: l.code, qty: l.qty, price: Math.round(Number(l.price)), method: l.method })),
      });
      st.clientId = null;
      // The pieces came off the place picked: the phone's count follows.
      st.lines.forEach((l) => {
        const s = catalog.find(l.code);
        if (s && s[st.place === 'Kolkata' ? 'kol' : 'cp'] !== null && s.total !== null) {
          const k = st.place === 'Kolkata' ? 'kol' : 'cp';
          // A piece nobody had scanned is matched with Shopify's count (as the sheet does).
          const took = Math.min(s[k], l.qty);
          catalog.update({ code: l.code, [k]: s[k] - took, total: Math.max(0, s.total - took), ns: Math.max(0, (s.ns || 0) - (l.qty - took)) });
        }
      });
      clearBill();
      st.day = r.day;
      st.data = r;
      toast('Bill ' + r.sale.bill + ' saved · ' + money(r.sale.paid) + (r.sale.payment ? ' ' + r.sale.payment : ''), 'ok');
      drawTop();
      drawDay();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      st.saving = false;
      drawBill();
    }
  }

  /* ---------------------------------------------------------------- the day's bills */

  async function loadDay() {
    try {
      st.data = await call('sales', { day: st.day });
      st.day = st.data.day;
      drawTop();
      drawDay();
    } catch (e) {
      put(dayBox, h('p', { class: 'error' }, e.message), h('button', { class: 'btn', onclick: loadDay }, 'Try again'));
    }
  }

  function drawDay() {
    const d = st.data;
    if (!d) { put(dayBox, h('p', { class: 'muted' }, 'Loading…')); return; }
    const s = d.summary;
    put(dayBox,
      h('div', { class: 'row between wrap gap' }, h('h2', null, d.day === d.today ? 'Today\'s bills' : 'Bills on ' + dayName(d.day)),
        h('input', { class: 'input date-in', type: 'date', value: st.day, max: d.today, 'aria-label': 'Day',
          onchange: (e) => { st.day = e.target.value || ''; st.data = null; drawDay(); loadDay(); } })),
      h('div', { class: 'tiles' },
        tile('Bills', s.bills), tile('Pieces', s.pieces),
        PAYMENTS.filter((p) => p !== 'Mixed' || s.by.Mixed).map((p) => tile(p, money(s.by[p] || 0))),
        s.credit ? tile('Credit notes', money(s.credit)) : null,
        tile('Taken in', money(s.paid))),
      s.discount ? h('p', { class: 'small muted' }, 'Discounts given: ', money(s.discount), '.') : null,
      d.bills.length ? h('ul', { class: 'bill-list' }, d.bills.map((b) => h('li', null, h('button', { class: 'bill-row' + (b.status === 'Cancelled' ? ' off' : ''), onclick: () => openBill(b) },
        h('span', { class: 'mono' }, b.bill),
        h('span', { class: 'grow ellipsis' }, b.time.slice(11, 16), ' · ', b.pieces, b.pieces === 1 ? ' piece' : ' pieces', ' · ', b.event),
        b.status === 'Cancelled' ? h('span', { class: 'badge badge-off' }, 'Cancelled') : h('b', null, money(b.paid), ' ', h('span', { class: 'small muted' }, b.payment))))))
        : h('p', { class: 'muted' }, 'No bills on this day.'));
  }

  async function openBill(b) {
    const mine = b.by.toLowerCase() === S.me.email.toLowerCase();
    const canCancel = b.canCancel; // the server's clock decides the 15 minutes, not the phone's
    const body = h('div', null,
      h('p', { class: 'small muted' }, dayName(b.time.slice(0, 10)), ' ', b.time.slice(11, 16), ' · ', b.event, ' · from ', b.place, ' · ', String(b.by).split('@')[0]),
      h('ul', { class: 'bill-lines plain' }, b.lines.map((l) => h('li', { class: 'row between gap' },
        h('span', { class: 'grow' }, h('span', { class: 'mono' }, l.code), ' ', l.item, ' ×', l.qty), h('span', null, money(l.qty * l.price))))),
      h('div', { class: 'bill-totals' },
        h('div', { class: 'row between' }, h('span', null, 'Total'), h('span', null, money(b.total))),
        b.discount ? h('div', { class: 'row between muted' }, h('span', null, 'Discount'), h('span', null, '− ', money(b.discount))) : null,
        b.creditUsed ? h('div', { class: 'row between muted' }, h('span', null, 'Credit note ', b.credit), h('span', null, '− ', money(b.creditUsed))) : null,
        h('div', { class: 'row between bill-pay' }, h('b', null, 'Paid'), h('b', null, money(b.paid), ' ', b.payment))),
      b.note ? h('p', null, 'Note: ', b.note) : null,
      b.status === 'Cancelled' ? h('p', { class: 'error' }, 'Cancelled: ', b.cancelled) : null,
      b.status !== 'Cancelled' && !canCancel ? h('p', { class: 'small muted' },
        mine ? 'You could cancel this bill for ' + st.data.cancelMinutes + ' minutes. Ask an Admin or Editor now.' : 'An Admin or Editor can cancel this bill.') : null);
    const choice = await dialog('Bill ' + b.bill, body,
      canCancel ? [{ label: 'Cancel this bill', value: 'cancel', kind: 'danger' }, { label: 'Close', value: null }] : null);
    if (choice !== 'cancel') return;
    const why = h('input', { class: 'input', maxlength: 200, placeholder: 'e.g. Customer changed her mind' });
    const ok = await dialog('Cancel bill ' + b.bill + '?', h('div', null,
      h('p', null, 'The pieces go back to ', b.place, ' and on the website.', b.creditUsed ? ' ' + money(b.creditUsed) + ' goes back on ' + b.credit + '.' : ''),
      field('Why', why)), [{ label: 'Cancel the bill', value: () => why.value.trim() || '', kind: 'danger' }, { label: 'Keep it', value: null }]);
    if (ok === null) return;
    if (!ok) { toast('Write why the bill is cancelled.', 'error'); return; }
    try {
      st.data = await call('saleCancel', { bill: b.bill, why: ok });
      b.lines.forEach((l) => {
        const s = catalog.find(l.code);
        const k = b.place === 'Kolkata' ? 'kol' : 'cp';
        if (s && s[k] !== null && s.total !== null) catalog.update({ code: l.code, [k]: s[k] + l.qty, total: s.total + l.qty });
      });
      toast('Bill ' + b.bill + ' cancelled. The pieces are back at ' + b.place + '.', 'ok');
      drawDay();
    } catch (e) { toast(e.message, 'error'); }
  }

  drawTop();
  drawBill();
  drawDay();
  loadDay();

  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    if (S.codeHandler === onCode) S.codeHandler = null;
    if (cam) cam.stop();
  };
}

function tile(label, value) {
  return h('div', { class: 'tile' }, h('div', { class: 'tile-label' }, label), h('div', { class: 'tile-value' }, value));
}
