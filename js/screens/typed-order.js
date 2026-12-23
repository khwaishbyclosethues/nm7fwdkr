// A WhatsApp or Instagram order typed in by hand (under Orders). Its pieces come off the place picked at once,
// and off the website; then it is packed by scanning, like a website order.
import { h, put, icon, toast, beep, money, uuid, shopifyImg, designNo, debounce } from '../ui.js';
import { catalog, call } from '../api.js';
import { KeyTiming } from '../scanner.js';
import { S, can, go, recall, remember } from '../state.js';
import { seg, field } from './scan.js';
import { creditCheck } from './credit.js';

const SOURCES = ['WhatsApp', 'Instagram', 'Other'];

export function renderNewOrder(view, onSaved) {
  const draft = recall('typedOrder', null);
  const st = Object.assign({ source: 'WhatsApp', customer: '', phone: '', payment: '', cod: '', note: '', lines: [], creditCode: '', creditAmount: '' },
    draft || {}, { creditInfo: null, q: '', saving: false });
  st.lines = st.lines.filter((l) => catalog.find(l.code));
  const keep = () => remember('typedOrder', { source: st.source, customer: st.customer, phone: st.phone, payment: st.payment, cod: st.cod,
    note: st.note, lines: st.lines, creditCode: st.creditCode, creditAmount: st.creditAmount });
  const seeStock = can('stock:view');

  const form = h('section', { class: 'card typed-form' });
  const picker = h('section', { class: 'card' });
  const linesBox = h('section', { class: 'card' });
  const payBox = h('section', { class: 'card' });
  put(view, h('a', { href: '#orders', class: 'back' }, icon('back'), 'All orders'),
    h('div', { class: 'scan-grid' }, h('div', { class: 'scan-left' }, form, picker), h('div', { class: 'scan-right' }, linesBox, payBox)));

  /* ---------------------------------------------------------------- customer */

  function drawForm() {
    put(form,
    h('h2', null, 'New WhatsApp / Instagram order'),
    h('p', { class: 'help' }, 'Each piece comes off the place you pick as soon as the order is saved, and off the website. Then pack it by scanning, like a website order.'),
    field('Order came from', seg(SOURCES, st.source, (v) => { st.source = v; keep(); drawForm(); })),
    field('Customer name', h('input', { class: 'input', value: st.customer, maxlength: 80, autocomplete: 'off', 'aria-label': 'Customer name',
      oninput: (e) => { st.customer = e.target.value; keep(); } })),
    field('Phone (optional)', h('input', { class: 'input', type: 'tel', value: st.phone, maxlength: 20, autocomplete: 'off', 'aria-label': 'Phone',
      oninput: (e) => { st.phone = e.target.value; keep(); } })));
  }
  drawForm();

  /* ---------------------------------------------------------------- adding pieces: by code or by design */

  const codeInput = h('input', { class: 'input mono code-input', placeholder: 'Scan or type a code', autocomplete: 'off', autocapitalize: 'characters',
    spellcheck: 'false', enterkeyhint: 'go', 'aria-label': 'Code' });
  const timing = new KeyTiming();
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); const v = codeInput.value.trim(); codeInput.value = ''; if (v) addCode(v, timing.wasScanner()); timing.reset(); } else if (e.key.length === 1) timing.key();
  });
  const results = h('div', { class: 'pick-results' });
  const search = h('input', { class: 'input search', type: 'search', placeholder: 'Or find by design no. or name', 'aria-label': 'Find a design',
    oninput: debounce((e) => { st.q = e.target.value; drawResults(); }, 150) });
  put(picker, h('h3', null, 'Add pieces'), h('div', { class: 'row gap code-row' }, codeInput,
    h('button', { class: 'btn', onclick: () => { const v = codeInput.value.trim(); codeInput.value = ''; if (v) addCode(v, false); } }, 'Add')),
  search, results);

  function drawResults() {
    if (!st.q.trim()) { put(results); return; }
    const found = catalog.search(st.q, 30).slice(0, 8);
    put(results, found.length ? found.map((d) => h('div', { class: 'pick' },
      d.image ? h('img', { src: shopifyImg(d.image, 120), alt: '', loading: 'lazy' }) : h('div', { class: 'thumb-empty' }),
      h('div', { class: 'grow' },
        h('div', { class: 'ellipsis' }, designNo(d.no), ' ', d.title),
        h('div', { class: 'row gap wrap' }, d.sizes.filter((s) => s.onWebsite !== 0).map((s) => h('button', { class: 'chip', title: s.code,
          onclick: () => addCode(s.code, false) }, [s.colour, s.size].filter(Boolean).join(' '), seeStock ? h('span', { class: 'muted' }, ' ' + (s.total || 0)) : null))))))
      : h('p', { class: 'small muted' }, 'No design found.'));
  }

  function addCode(code, scanned) {
    const s = catalog.find(code);
    if (!s) { beep(false); toast('No size has the code ' + String(code).toUpperCase() + '.', 'error'); return; }
    beep(true);
    const same = st.lines.find((l) => l.code === s.code);
    if (same) same.qty = Math.min(50, same.qty + 1);
    else st.lines.push({ code: s.code, qty: 1, place: seeStock && !(s.cp > 0) && s.kol > 0 ? 'Kolkata' : 'CP Tank' });
    keep();
    drawLines();
    if (!scanned) toast(s.code + ' added.', 'ok');
  }
  S.codeHandler = (code) => addCode(code, true);

  /* ---------------------------------------------------------------- the pieces */

  function drawLines() {
    put(linesBox, h('h3', null, 'Pieces'),
      st.lines.length ? h('ul', { class: 'bill-lines' }, st.lines.map((l, i) => {
        const s = catalog.find(l.code);
        const d = (s && s.design) || {};
        const have = seeStock && s ? (l.place === 'Kolkata' ? s.kol : s.cp) : null;
        // Shopify's pieces nobody has scanned yet (they were put at CP Tank at the start): the order takes them.
        const fromShopify = unscannedAt(s, l.place);
        const setQty = (n) => { l.qty = Math.max(1, Math.min(50, n)); keep(); drawLines(); };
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
              seg(S.me.locations, l.place, (v) => { l.place = v; keep(); drawLines(); },
                S.me.locations.map((p) => (seeStock && s ? p + ' (' + (p === 'Kolkata' ? s.kol : s.cp) + ')' : p)))),
            have !== null && fromShopify > 0 ? h('div', { class: 'small notscanned' }, fromShopify, ' more not scanned yet (Shopify\'s number): scan the piece when you pack it.') : null,
            have !== null && have + fromShopify < l.qty ? h('div', { class: 'small warnc' }, icon('warn'), ' ', l.place, ' has ', have + fromShopify, ': ',
              l.qty - have - fromShopify, ' will be "not in hand" until it arrives') : null),
          h('button', { class: 'btn ghost icon-btn', title: 'Take off the order', 'aria-label': 'Take off the order',
            onclick: () => { st.lines.splice(i, 1); keep(); drawLines(); } }, icon('close')));
      })) : h('p', { class: 'muted' }, 'Scan the stickers, type the codes, or find the designs on the left.'));
  }

  /* ---------------------------------------------------------------- payment and save */

  function drawPay() {
    put(payBox,
      field('Payment', seg(['Prepaid', 'COD'], st.payment, (v) => { st.payment = v; keep(); drawPay(); }, ['Prepaid', 'Cash on delivery'])),
      st.payment === 'COD' ? field('COD amount to collect ₹', h('input', { class: 'input', type: 'number', min: 1, inputmode: 'numeric', value: st.cod,
        'aria-label': 'COD amount', oninput: (e) => { st.cod = e.target.value; keep(); } })) : null,
      can('credit') ? field('Credit note code (optional)', h('input', { class: 'input mono', value: st.creditCode, placeholder: 'CN-XXXXXX', autocapitalize: 'characters',
        autocomplete: 'off', 'aria-label': 'Credit note code', onchange: async (e) => {
          st.creditCode = e.target.value.trim(); keep();
          st.creditInfo = st.creditCode ? await creditCheck(st.creditCode) : null;
          if (st.creditInfo && !st.creditInfo.error && !st.creditAmount) st.creditAmount = String(st.creditInfo.balance);
          drawPay();
        } })) : null,
      st.creditInfo ? h('p', { class: 'small ' + (st.creditInfo.error ? 'error' : 'ok') }, st.creditInfo.error || st.creditInfo.text) : null,
      st.creditCode && st.creditInfo && !st.creditInfo.error ? field('Amount used from it ₹', h('input', { class: 'input', type: 'number', min: 1,
        inputmode: 'numeric', value: st.creditAmount, 'aria-label': 'Credit used', oninput: (e) => { st.creditAmount = e.target.value; keep(); } })) : null,
      field('Note (optional)', h('input', { class: 'input', value: st.note, maxlength: 200, placeholder: 'Address, colour, anything to remember',
        'aria-label': 'Note', oninput: (e) => { st.note = e.target.value; keep(); } })),
      h('button', { class: 'btn primary big', disabled: st.saving, onclick: save }, st.saving ? 'Saving…' : 'Save order'),
      h('button', { class: 'btn ghost small', onclick: () => { remember('typedOrder', null); go('orders'); } }, 'Throw this away'));
  }

  async function save() {
    if (!st.customer.trim()) { toast('Write the customer\'s name.', 'error'); return; }
    if (!st.lines.length) { toast('Add at least one piece.', 'error'); return; }
    if (!st.payment) { toast('Pick Prepaid or Cash on delivery.', 'error'); return; }
    if (st.payment === 'COD' && !(Number(st.cod) >= 1)) { toast('Write the COD amount to collect.', 'error'); return; }
    if (st.creditCode && !(st.creditInfo && !st.creditInfo.error)) { toast('Check the credit note code, or clear it.', 'error'); return; }
    st.saving = true;
    drawPay();
    try {
      const o = await call('orderCreate', {
        source: st.source, customer: st.customer.trim(), phone: st.phone, payment: st.payment, cod: Number(st.cod) || 0, note: st.note.trim(),
        creditCode: st.creditCode, creditAmount: Number(st.creditAmount) || 0, clientId: st.clientId || (st.clientId = uuid()),
        lines: st.lines.map((l) => ({ code: l.code, qty: l.qty, place: l.place })),
      });
      st.lines.forEach((l) => {
        const s = catalog.find(l.code);
        const k = l.place === 'Kolkata' ? 'kol' : 'cp';
        if (s && s[k] !== null && s.total !== null) {
          const took = Math.min(s[k], l.qty);
          const fromShopify = Math.min(unscannedAt(s, l.place), l.qty - took);
          catalog.update({ code: l.code, [k]: s[k] - took, total: s.total - took, ns: Math.max(0, (s.ns || 0) - fromShopify) });
        }
      });
      remember('typedOrder', null);
      toast('Order ' + o.name + ' saved. Pack it by scanning each piece.', 'ok');
      onSaved(o);
    } catch (e) {
      toast(e.message, 'error');
      st.saving = false;
      drawPay();
    }
  }

  drawLines();
  drawPay();
  return () => { S.codeHandler = null; };
}

/** Pieces of a size nobody has scanned yet that the sheet still counts at a place (Shopify's number from the start, at CP Tank). */
function unscannedAt(s, place) {
  return s && s.proof === 'imported' && place === S.me.locations[0] ? s.ns || 0 : 0;
}
