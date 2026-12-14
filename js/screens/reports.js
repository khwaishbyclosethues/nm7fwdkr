// Reports: how much stock there is and how sure we are of it, and every change made.
import { h, put, add, icon, proofMark, money, designNo, debounce, csv, download, toast, dialog, shopifyImg, PROOF } from '../ui.js';
import { catalog, call } from '../api.js';
import { S, can, recall, remember } from '../state.js';
import { historyTable, actionName, locKey } from '../components.js';
import { seg, field } from './scan.js';

export function renderReports(view, tab) {
  tab = ['today', 'sales', 'stock', 'changes'].includes(tab) ? tab : 'today';
  const tabs = h('div', { class: 'tabs-inline' },
    h('a', { href: '#reports/today', class: tab === 'today' ? 'on' : '' }, 'Today'),
    h('a', { href: '#reports/sales', class: tab === 'sales' ? 'on' : '' }, 'Sales'),
    h('a', { href: '#reports/stock', class: tab === 'stock' ? 'on' : '' }, 'Stock'),
    h('a', { href: '#reports/changes', class: tab === 'changes' ? 'on' : '' }, 'Changes'));
  const body = h('div');
  put(view, tabs, body);
  if (tab === 'today') return todayReport(body);
  if (tab === 'sales') return salesReport(body);
  return tab === 'stock' ? stockReport(body) : changesReport(body);
}

/* ------------------------------------------------------------------ today: one day on one screen */

function shiftDay(day, n) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function todayReport(view) {
  const st = { day: '' }; // empty: the server's today
  const out = h('div');
  add(view, out);
  let seq = 0;

  async function load() {
    const mine = ++seq;
    put(out, h('p', { class: 'muted' }, 'Loading…'));
    try {
      const d = await call('daySummary', { day: st.day });
      if (mine === seq) { st.day = d.day; draw(d); }
    } catch (e) {
      if (mine === seq) put(out, h('p', { class: 'error' }, e.message), h('button', { class: 'btn', onclick: load }, 'Try again'));
    }
  }

  function line(label, value, href, warn) {
    if (!value) return null;
    return h(href ? 'a' : 'div', { class: 'day-line' + (warn ? ' warnc' : ''), href }, h('span', { class: 'grow' }, label), h('b', null, value),
      href ? icon('back', 'flip') : null);
  }
  function card(title, rows, empty) {
    const list = rows.filter(Boolean);
    return h('section', { class: 'card' }, h('h2', null, title), list.length ? list : h('p', { class: 'small muted' }, empty));
  }

  function draw(d) {
    const isToday = d.day === d.today;
    const s = d.sales, ex = s.exhibition;
    const pieces = s.website.pieces + s.typed.pieces + s.shop + (ex ? ex.pieces : 0);
    const fmt = new Date(d.day + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    put(out,
      h('section', { class: 'card' },
        h('div', { class: 'row between wrap gap' },
          h('h2', null, isToday ? 'Today' : fmt),
          h('div', { class: 'row gap' },
            h('button', { class: 'btn small', 'aria-label': 'Day before', onclick: () => { st.day = shiftDay(d.day, -1); load(); } }, icon('back')),
            h('input', { class: 'input date-in', type: 'date', value: d.day, max: d.today, 'aria-label': 'Day', onchange: (e) => { st.day = e.target.value; load(); } }),
            h('button', { class: 'btn small', 'aria-label': 'Next day', disabled: isToday, onclick: () => { st.day = shiftDay(d.day, 1); load(); } }, icon('back', 'flip')))),
        isToday ? h('p', { class: 'small muted' }, fmt, '. Open this page again later for the latest numbers.') : null,
        h('div', { class: 'tiles' },
          tile('Pieces sold', pieces), tile('Website orders', s.website.orders), tile('WhatsApp / IG orders', s.typed.orders),
          tile('Exhibition taken in', money(ex ? ex.paid : 0)))),
      h('div', { class: 'two-col' },
        h('div', null,
          card('Sales', [
            line('Website: ' + s.website.orders + (s.website.orders === 1 ? ' order' : ' orders'), s.website.orders ? s.website.pieces + ' pcs' : 0, '#orders'),
            line('WhatsApp / Instagram: ' + s.typed.orders + (s.typed.orders === 1 ? ' order' : ' orders'), s.typed.orders ? s.typed.pieces + ' pcs' : 0, '#orders'),
            line('Shop sales', s.shop ? s.shop + ' pcs' : 0),
            ex ? line('Exhibition: ' + ex.bills + (ex.bills === 1 ? ' bill' : ' bills'), ex.pieces + ' pcs', '#sell') : null,
            ex ? h('div', { class: 'day-sub small' }, ['Cash', 'UPI', 'Card', 'Mixed'].filter((k) => ex.by[k]).map((k) => k + ' ' + money(ex.by[k])).join(' · ') || 'Nothing paid',
              ex.credit ? ' · credit notes ' + money(ex.credit) : '', ex.discount ? ' · discounts ' + money(ex.discount) : '',
              ex.cancelled ? ' · ' + ex.cancelled + ' cancelled' : '') : null,
          ], 'Nothing sold on this day.'),
          card(isToday ? 'Orders right now' : 'Orders (as they are now)', [
            line('To pack', d.orders.toPack, '#orders'),
            line('Packed, waiting for tracking', d.orders.waiting, '#orders'),
            line('Not marked shipped on the website', d.orders.notShipped, '#orders', true),
            line('Orders with a piece not in hand', d.orders.notInHand, '#orders', true),
            line('Sent on this day', d.orders.sent),
            line('Cancelled on this day', d.orders.cancelled),
          ], 'No orders waiting.'),
          card('Credit notes', [
            line('Given', d.credit.given ? d.credit.given + ' · ' + money(d.credit.givenAmount) : 0, '#credit'),
            line('Used', d.credit.used ? money(d.credit.used) : 0, '#credit'),
            line('Running out in ' + d.credit.soonDays + ' days (remind them)', d.credit.soon ? d.credit.soon + ' · ' + money(d.credit.soonAmount) : 0, '#credit', true),
          ], 'None given or used.')),
        h('div', null,
          card('Stock', [
            line('Received', d.stock.received), line('From tailors', d.stock.fromTailor), line('Returns, good', d.stock.returns),
            line('Returns, damaged', d.stock.returnsDamaged, null, true), line('Marked damaged', d.stock.damaged, null, true),
            line('Damaged written off', d.stock.writtenOff), line('Moves between places', d.stock.moved),
            line('Hand corrections', d.stock.corrections, '#reports/changes'), line('Stock counts saved', d.stock.counts),
            line('Website updates that failed', d.websiteErrors, can('website:retry') ? '#admin' : null, true),
          ], 'No stock changes on this day.'),
          card('Tailors', [
            line('Pieces still with tailors', d.tailor.pending, can('tailor:view') ? '#tailors' : null),
            line('Came back on this day', d.tailor.back),
          ], 'Nothing with the tailors.'),
          d.people.length ? card('Who did what', d.people.map((p) => line(String(p.user).split('@')[0], p.changes + (p.changes === 1 ? ' change' : ' changes')))) : null)));
  }

  load();
  return null;
}

/* ------------------------------------------------------------------ sales: what sold, best first */

/** Today in India time, as yyyy-mm-dd. */
function istDay(offsetDays) {
  return new Date(Date.now() + 5.5 * 3600e3 + (offsetDays || 0) * 86400e3).toISOString().slice(0, 10);
}

const PERIODS = [
  ['today', 'Today', () => [istDay(0), istDay(0)]],
  ['yesterday', 'Yesterday', () => [istDay(-1), istDay(-1)]],
  ['7', 'Last 7 days', () => [istDay(-6), istDay(0)]],
  ['30', 'Last 30 days', () => [istDay(-29), istDay(0)]],
  ['month', 'This month', () => [istDay(0).slice(0, 8) + '01', istDay(0)]],
  ['custom', 'Pick days', null],
];

function salesReport(view) {
  const st = recall('rsales', { period: '7', from: istDay(-6), to: istDay(0) });
  const controls = h('section', { class: 'card' });
  const out = h('div');
  add(view, controls, out);

  function range() {
    const p = PERIODS.find((x) => x[0] === st.period);
    return p && p[2] ? p[2]() : [st.from, st.to];
  }

  function drawControls() {
    const [from, to] = range();
    put(controls,
      h('div', { class: 'chips' }, PERIODS.map(([k, label]) => h('button', { class: 'chip' + (st.period === k ? ' on' : ''),
        onclick: () => { st.period = k; if (k === 'custom') { st.from = from; st.to = to; } remember('rsales', st); drawControls(); load(); } }, label))),
      st.period === 'custom' ? h('div', { class: 'row gap wrap' },
        field('From', h('input', { class: 'input', type: 'date', value: st.from, onchange: (e) => { st.from = e.target.value; remember('rsales', st); load(); } })),
        field('To', h('input', { class: 'input', type: 'date', value: st.to, onchange: (e) => { st.to = e.target.value; remember('rsales', st); load(); } }))) : null,
      h('p', { class: 'small muted' }, from === to ? from : from + ' to ' + to,
        ' · website and typed-in orders count when they came in, exhibition bills when saved, shop sales when scanned out.'));
  }

  let seq = 0;
  async function load() {
    const [from, to] = range();
    const mine = ++seq;
    put(out, h('p', { class: 'muted' }, 'Loading…'));
    try {
      const r = await call('summary', { from, to });
      if (mine === seq) draw(r);
    } catch (e) {
      if (mine === seq) put(out, h('p', { class: 'error' }, e.message));
    }
  }

  function draw(r) {
    const t = r.totals;
    const maxDay = Math.max(1, ...r.days.map((d) => d.pieces));
    const design = (pid) => catalog.designs.get(String(pid));
    put(out,
      h('div', { class: 'tiles' },
        tile('Pieces sold', t.pieces), tile('Website', t.online), tile('Shop', t.shop), tile('Exhibition', t.event || 0),
        tile('WhatsApp / IG and other orders', t.other), tile('Returns', t.returns), tile('At website price', money(Math.round(t.value)))),
      t.pieces ? null : h('div', { class: 'card empty' }, icon('chart', 'big'), h('p', null, 'Nothing sold in these days.')),
      r.topDesigns.length ? h('section', { class: 'card' },
        h('h2', null, 'Best designs'),
        h('ol', { class: 'top-list' }, r.topDesigns.slice(0, 15).map((d, i) => {
          const cd = design(d.pid);
          return h('li', { class: 'top-item' + (i < 2 ? ' top-best' : '') },
            h('span', { class: 'rank' }, i + 1),
            cd && cd.image ? h('img', { src: shopifyImg(cd.image, 100), alt: '', loading: 'lazy' }) : h('div', { class: 'thumb-empty' }),
            h('a', { class: 'grow', href: '#find/' + d.pid },
              h('div', { class: 'ellipsis' }, d.no ? designNo(d.no) + ' ' : '', d.title),
              h('div', { class: 'small muted' }, d.online ? d.online + ' website' : '', d.online && d.shop ? ' · ' : '', d.shop ? d.shop + ' shop / other' : '',
                d.type ? ' · ' + d.type : '')),
            h('div', { class: 'top-num' }, h('b', null, d.pieces), h('div', { class: 'small muted' }, money(Math.round(d.value)))));
        }))) : null,
      r.days.length > 1 && t.pieces ? h('section', { class: 'card' }, h('h2', null, 'Pieces per day'),
        h('div', { class: 'day-bars' }, r.days.map((d) => h('div', { class: 'day-bar', title: d.day + ': ' + d.pieces },
          h('span', { class: 'day-label small muted' }, d.day.slice(5)),
          h('span', { class: 'day-fill', style: { width: (d.pieces / maxDay) * 100 + '%' } }),
          h('span', { class: 'small' }, d.pieces))))) : null,
      h('div', { class: 'two-col' },
        h('div', null,
          r.topSizes.length ? h('section', { class: 'card' }, h('h2', null, 'Best sizes'), smallTable(['Code', 'Colour / size', 'Sold', 'In hand'],
            r.topSizes.slice(0, 15).map((x) => [h('span', { class: 'mono' }, x.code), [x.colour, x.size].filter(Boolean).join(' · '), h('b', null, x.pieces), x.stock]))) : null,
          r.runningLow.length ? h('section', { class: 'card' }, h('h2', null, 'Selling, and running low'),
            h('p', { class: 'help' }, 'Ready-to-ship sizes that sold in these days and have ', r.lowAt, ' or fewer pieces in hand now.'),
            smallTable(['Code', 'Colour / size', 'Sold', 'In hand'],
              r.runningLow.map((x) => [h('span', { class: 'mono' }, x.code), [x.colour, x.size].filter(Boolean).join(' · '), x.pieces, h('b', { class: 'warnc' }, x.stock)]))) : null),
        h('div', null,
          r.notSelling.length ? h('section', { class: 'card' }, h('h2', null, 'In hand, did not sell'),
            h('p', { class: 'help' }, 'Designs with the most pieces in hand and no sale in these days.'),
            smallTable(['Design', 'In hand'], r.notSelling.map((x) => [h('a', { href: '#find/' + x.pid }, x.no ? designNo(x.no) + ' ' : '', x.title), x.stock]))) : null,
          r.people.length ? h('section', { class: 'card' }, h('h2', null, 'Who did what'),
            smallTable(['Person', 'Changes', 'Scanned', 'Typed', 'Hand'],
              r.people.map((p) => [String(p.user).split('@')[0], p.changes, p.scanned, p.typed, p.manual]))) : null)));
  }

  drawControls();
  load();
  return null;
}

function smallTable(head, rows) {
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', null, h('tr', null, head.map((x, i) => h('th', { class: i >= head.length - (head.length > 3 ? 3 : 2) && i > 0 ? 'num' : '' }, x)))),
    h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: i >= head.length - (head.length > 3 ? 3 : 2) && i > 0 ? 'num' : '' }, c)))))));
}

function stockReport(view) {
  const st = recall('rstock', { q: '', type: 'all', place: 'all', proof: 'all', inStock: true });
  const tiles = h('div', { class: 'tiles' });
  const controls = h('section', { class: 'card' });
  const tableBox = h('div');
  add(view, tiles, controls, tableBox);
  let shown = 300;

  function filtered() {
    const q = st.q.trim().toLowerCase();
    return catalog.sizes.filter((s) => {
      const d = s.design || {};
      if (st.type === 'ready' && d.type === 'Pre-order') return false;
      if (st.type === 'pre' && d.type !== 'Pre-order') return false;
      const n = st.place === 'all' ? s.total : s[locKey(st.place)];
      if (st.inStock && !(n > 0)) return false;
      if (st.proof !== 'all' && (s.proof || 'none') !== st.proof) return false;
      if (q && !(s.code.toLowerCase().includes(q) || String(d.title).toLowerCase().includes(q) || String(s.colour).toLowerCase().includes(q)
        || designNo(d.no).includes(q.replace(/^#?/, '#')))) return false;
      return true;
    });
  }

  function drawTiles() {
    const all = catalog.sizes;
    const sum = (f) => all.reduce((t, s) => t + (f(s) || 0), 0);
    const pieces = sum((s) => s.total);
    const byProof = (p) => sum((s) => (s.proof === p ? s.total : 0));
    const scanned = byProof('scan');
    const pct = pieces ? Math.round((scanned / pieces) * 100) : 0;
    put(tiles, 
      tile('Pieces in hand', pieces),
      tile('CP Tank', sum((s) => s.cp)),
      tile('Kolkata', sum((s) => s.kol)),
      tile('Sizes in stock', all.filter((s) => s.total > 0).length),
      sum((s) => s.damaged) ? tile('Damaged, kept aside', sum((s) => s.damaged)) : null,
      h('div', { class: 'tile wide' },
        h('div', { class: 'tile-label' }, 'How sure: pieces by their last change'),
        h('div', { class: 'bar', role: 'img', 'aria-label': `${pct}% scanned` },
          ['scan', 'typed', 'manual', 'imported'].map((p) => {
            const n = byProof(p);
            return n ? h('span', { class: 'bar-' + p, style: { width: (n / pieces) * 100 + '%' }, title: PROOF[p].label + ': ' + n }) : null;
          })),
        h('div', { class: 'legend small' }, ['scan', 'typed', 'manual', 'imported'].map((p) =>
          h('span', null, proofMark(p, true), ' ', byProof(p)))),
        h('div', { class: 'small muted' }, pct + '% of pieces proven by a scan. "From website" pieces are the starting numbers, not checked yet.')));
  }

  function drawControls() {
    put(controls, 
      h('input', { class: 'input search', type: 'search', placeholder: 'Search code, design, colour', value: st.q, 'aria-label': 'Search',
        oninput: debounce((e) => { st.q = e.target.value; save(); drawTable(); }, 200) }),
      h('div', { class: 'row gap wrap' },
        field('Type', seg(['all', 'ready', 'pre'], st.type, (v) => { st.type = v; save(); drawControls(); drawTable(); }, ['All', 'Ready', 'Pre-order'])),
        field('Place', seg(['all', 'CP Tank', 'Kolkata'], st.place, (v) => { st.place = v; save(); drawControls(); drawTable(); }, ['Both', 'CP Tank', 'Kolkata'])),
        field('Last change', seg(['all', 'scan', 'typed', 'manual', 'imported'], st.proof, (v) => { st.proof = v; save(); drawControls(); drawTable(); },
          ['Any', 'Scanned', 'Typed', 'Hand', 'From website']))),
      h('div', { class: 'row between wrap' },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.inStock, onchange: (e) => { st.inStock = e.target.checked; save(); drawTable(); } }), ' Only sizes with pieces'),
        h('button', { class: 'btn small', onclick: exportCsv }, 'Download as spreadsheet (CSV)')));
  }

  function save() { shown = 300; remember('rstock', st); }

  function drawTable() {
    const rows = filtered();
    const total = rows.reduce((t, s) => t + (s.total || 0), 0);
    put(tableBox, 
      h('p', { class: 'muted small' }, `${rows.length} sizes · ${total} pieces`),
      h('div', { class: 'table-wrap card flush' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, ['Code', 'Design', 'Colour', 'Size', 'Type', 'Price', 'CP Tank', 'Kolkata', 'Total', 'Damaged', 'How sure', 'Last change']
          .map((x, i) => h('th', { class: i >= 5 && i <= 9 ? 'num' : '' }, x)))),
        h('tbody', null, rows.slice(0, shown).map((s) => h('tr', null,
          h('td', { class: 'mono' }, h('a', { href: '#find/' + s.productId }, s.code)),
          h('td', null, designNo(s.design.no), ' ', h('span', { class: 'small' }, s.design.title)),
          h('td', null, s.colour), h('td', null, s.size),
          h('td', { class: 'small' }, s.design.type),
          h('td', { class: 'num' }, money(s.price)),
          h('td', { class: 'num' }, s.cp), h('td', { class: 'num' }, s.kol), h('td', { class: 'num' }, h('b', null, s.total)),
          h('td', { class: 'num warnc' }, s.damaged || ''),
          h('td', null, proofMark(s.proof, true)),
          h('td', { class: 'small muted nowrap' }, String(s.lastUpdated || '').slice(0, 16))))))),
      rows.length > shown ? h('button', { class: 'btn', onclick: () => { shown += 500; drawTable(); } }, `Show more (${rows.length - shown} left)`) : null);
  }

  function exportCsv() {
    const rows = filtered();
    download('stockshelf-stock.csv', csv([['Code', 'Design No', 'Title', 'Colour', 'Size', 'Type', 'Price', 'CP Tank', 'Kolkata', 'Total', 'Damaged', 'How sure', 'Last updated']]
      .concat(rows.map((s) => [s.code, s.design.no, s.design.title, s.colour, s.size, s.design.type, s.price, s.cp, s.kol, s.total, s.damaged || 0,
        PROOF[s.proof] ? PROOF[s.proof].label : '', s.lastUpdated]))));
  }

  drawTiles();
  drawControls();
  drawTable();
  const onCat = () => { drawTiles(); drawTable(); };
  catalog.listeners.add(onCat);
  return () => catalog.listeners.delete(onCat);
}

function tile(label, value) {
  return h('div', { class: 'tile' }, h('div', { class: 'tile-label' }, label), h('div', { class: 'tile-value' }, value));
}

function changesReport(view) {
  const st = { q: '', rows: [] };
  const box = h('div');
  const search = h('input', { class: 'input search', type: 'search', placeholder: 'Filter: code, person, design, action', 'aria-label': 'Filter',
    oninput: debounce((e) => { st.q = e.target.value.toLowerCase(); draw(); }, 150) });
  add(view, h('section', { class: 'card' }, h('div', { class: 'row gap' }, search,
    h('button', { class: 'btn', onclick: load }, icon('sync'), 'Refresh'),
    h('button', { class: 'btn', onclick: exportCsv }, 'CSV'))), box);

  async function load() {
    put(box, h('p', { class: 'muted' }, 'Loading…'));
    try {
      st.rows = await call('history', { limit: 1000 });
      draw();
    } catch (e) {
      put(box, h('p', { class: 'error' }, e.message));
    }
  }

  function filtered() {
    if (!st.q) return st.rows;
    return st.rows.filter((r) => [r.code, r.user, r.design, r.variant, actionName(r.action), r.note, r.location].join(' ').toLowerCase().includes(st.q));
  }

  function draw() {
    const rows = filtered();
    put(box, h('p', { class: 'muted small' }, rows.length + ' changes (latest 1000)'),
      h('div', { class: 'card flush' }, historyTable(rows.slice(0, 400).map((r) => ({ ...r, canUndo: r.canUndo && mayUndo(r) })), { onUndo: undo })));
  }

  /** Admins and Editors undo any latest change; everyone else their own, for a few minutes. */
  function mayUndo(r) {
    if (can('undo')) return true;
    const t = Date.parse(String(r.time).replace(' ', 'T') + '+05:30');
    return String(r.user).toLowerCase() === S.me.email && Date.now() - t < (S.me.ownUndoMinutes || 15) * 60e3;
  }

  async function undo(r) {
    const ok = await dialog('Undo this change?', h('div', null,
      h('p', null, h('b', null, actionName(r.action)), ' of ', h('span', { class: 'mono' }, r.code), ' by ', r.user, ' at ', r.time, '.'),
      h('p', null, 'The size goes back to exactly how it was before, at both places. If the website count changed, it is changed back too.')),
    [{ label: 'Undo it', value: true, kind: 'danger' }, { label: 'Keep', value: false }]);
    if (!ok) return;
    try {
      const res = await call('undo', { row: r.row, code: r.code });
      catalog.update(res);
      toast('Undone. Website: ' + res.website, 'ok');
      load();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  function exportCsv() {
    download('stockshelf-changes.csv', csv([['Time', 'User', 'Action', 'Code', 'Design', 'Variant', 'Place', 'Change', 'Total after', 'How', 'Note', 'Website change', 'Website result', 'Undone']]
      .concat(filtered().map((r) => [r.time, r.user, actionName(r.action), r.code, r.design, r.variant, r.location, r.change, r.totalAfter,
        PROOF[r.method] ? PROOF[r.method].label : r.method, r.note, r.websiteChange, r.websiteResult, r.undone]))));
  }

  load();
  return null;
}
