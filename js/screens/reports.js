// Reports: how much stock there is and how sure we are of it, and every change made.
import { h, put, add, clear, icon, proofMark, money, designNo, debounce, csv, download, toast, dialog, PROOF } from '../ui.js';
import { catalog, call } from '../api.js';
import { can, recall, remember } from '../state.js';
import { historyTable, actionName, locKey } from '../components.js';
import { seg, field } from './scan.js';

export function renderReports(view, tab) {
  tab = tab === 'changes' ? 'changes' : 'stock';
  const tabs = h('div', { class: 'tabs-inline' },
    h('a', { href: '#reports/stock', class: tab === 'stock' ? 'on' : '' }, 'Stock'),
    h('a', { href: '#reports/changes', class: tab === 'changes' ? 'on' : '' }, 'Changes'));
  const body = h('div');
  put(view, tabs, body);
  return tab === 'stock' ? stockReport(body) : changesReport(body);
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
        h('thead', null, h('tr', null, ['Code', 'Design', 'Colour', 'Size', 'Type', 'Price', 'CP Tank', 'Kolkata', 'Total', 'How sure', 'Last change']
          .map((x, i) => h('th', { class: i >= 5 && i <= 8 ? 'num' : '' }, x)))),
        h('tbody', null, rows.slice(0, shown).map((s) => h('tr', null,
          h('td', { class: 'mono' }, h('a', { href: '#find/' + s.productId }, s.code)),
          h('td', null, designNo(s.design.no), ' ', h('span', { class: 'small' }, s.design.title)),
          h('td', null, s.colour), h('td', null, s.size),
          h('td', { class: 'small' }, s.design.type),
          h('td', { class: 'num' }, money(s.price)),
          h('td', { class: 'num' }, s.cp), h('td', { class: 'num' }, s.kol), h('td', { class: 'num' }, h('b', null, s.total)),
          h('td', null, proofMark(s.proof, true)),
          h('td', { class: 'small muted nowrap' }, String(s.lastUpdated || '').slice(0, 16))))))),
      rows.length > shown ? h('button', { class: 'btn', onclick: () => { shown += 500; drawTable(); } }, `Show more (${rows.length - shown} left)`) : null);
  }

  function exportCsv() {
    const rows = filtered();
    download('stockshelf-stock.csv', csv([['Code', 'Design No', 'Title', 'Colour', 'Size', 'Type', 'Price', 'CP Tank', 'Kolkata', 'Total', 'How sure', 'Last updated']]
      .concat(rows.map((s) => [s.code, s.design.no, s.design.title, s.colour, s.size, s.design.type, s.price, s.cp, s.kol, s.total,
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
      h('div', { class: 'card flush' }, historyTable(rows.slice(0, 400), { onUndo: can('undo') ? undo : null })));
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
