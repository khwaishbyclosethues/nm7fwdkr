// Find: search designs by number, name, code or colour; open a design to see every size, its code and stock.
import { h, put, clear, icon, proofMark, money, designNo, shopifyImg, debounce, toast, dialog, uuid } from '../ui.js';
import { catalog, call } from '../api.js';
import { S, ACTIONS, can, canMove, go, recall, remember } from '../state.js';
import { seg, field } from './scan.js';
import { typeBadge, priceLine, showHistory } from '../components.js';
import { addToLabels } from './labels.js';
import { renderArticleForm } from './article.js';

export function renderFind(view, productId) {
  if (productId === 'new') {
    if (!can('articles:add')) { go('find'); return undefined; }
    renderArticleForm(view, null);
    return undefined;
  }
  if (productId) return renderDesign(view, productId);
  const st = recall('find', { q: '', filter: 'all' });
  const input = h('input', { class: 'input search', type: 'search', placeholder: 'Design no., name, code or colour', value: st.q,
    'aria-label': 'Search', oninput: debounce((e) => { st.q = e.target.value; remember('find', st); draw(); }, 150) });
  const filters = [['all', 'All'], ['ready', 'Ready to ship'], ['pre', 'Pre-order']];
  if (can('stock:view')) filters.push(['instock', 'In hand'], ['unchecked', 'Not scanned yet']);
  if ([...catalog.designs.values()].some((d) => d.hand)) filters.push(['hand', 'Not on website']);
  const chipRow = h('div', { class: 'chips' });
  const grid = h('div', { class: 'design-grid' });
  const count = h('p', { class: 'muted small' });
  const addBtn = can('articles:add') ? h('a', { class: 'btn', href: '#find/new' }, icon('plus'), 'Add an article by hand') : null;
  put(view, h('section', { class: 'card' }, input, chipRow, h('div', { class: 'row between wrap gap' }, count, addBtn)), grid);

  function drawChips() {
    put(chipRow, filters.map(([k, label]) => h('button', { class: 'chip' + (st.filter === k ? ' on' : ''),
      onclick: () => { st.filter = k; remember('find', st); drawChips(); draw(); } }, label)));
  }

  function keep(d) {
    if (st.filter === 'ready') return d.type !== 'Pre-order';
    if (st.filter === 'pre') return d.type === 'Pre-order';
    if (st.filter === 'instock') return d.sizes.some((s) => s.total > 0);
    if (st.filter === 'unchecked') return d.sizes.some((s) => s.ns > 0);
    if (st.filter === 'hand') return d.hand;
    return true;
  }

  function draw(live) {
    // Every design on one page. Photos load as they scroll into sight.
    const found = catalog.search(st.q, 100000).filter(keep);
    count.textContent = found.length + (found.length === 1 ? ' design' : ' designs');
    const tiles = found.map(designTile);
    const old = [...grid.children];
    // New numbers from another phone: change the tiles in place, so the page does not jump while scrolling.
    if (live === true && old.length === tiles.length && old.every((e, i) => e.getAttribute('href') === tiles[i].getAttribute('href'))) {
      old.forEach((e, i) => { if (e.innerHTML !== tiles[i].innerHTML) e.replaceChildren(...tiles[i].childNodes); });
      return;
    }
    put(grid, tiles);
  }

  drawChips();
  draw();
  S.codeHandler = (code) => {
    const s = catalog.find(code);
    if (s) go('find/' + s.productId); else toast('No size has the code ' + code, 'error');
  };
  if (matchMedia('(min-width: 900px)').matches) input.focus();
  // Numbers changed by a scan on any phone show here within seconds.
  const onCat = () => draw(true);
  catalog.listeners.add(onCat);
  return () => { S.codeHandler = null; catalog.listeners.delete(onCat); };
}

function designTile(d) {
  const total = can('stock:view') ? d.sizes.reduce((t, s) => t + (s.total || 0), 0) : null;
  const ns = can('stock:view') ? d.sizes.reduce((t, s) => t + (s.ns || 0), 0) : 0;
  return h('a', { class: 'dtile', href: '#find/' + d.productId },
    h('div', { class: 'dtile-img' }, d.image ? h('img', { src: shopifyImg(d.image, 300), alt: '', loading: 'lazy' }) : icon('tag')),
    h('div', { class: 'dtile-body' },
      h('div', { class: 'row between' }, h('span', { class: 'dno' }, designNo(d.no)), typeBadge(d.type)),
      h('div', { class: 'dtile-title' }, d.title),
      d.hand ? h('div', { class: 'hand-note' }, 'Not on website') : null,
      h('div', { class: 'small muted' }, d.sizes.length + ' sizes', total !== null ? ' · ' + total + ' in hand' : ''),
      ns ? h('div', { class: 'small notscanned' }, ns + ' not scanned yet') : null));
}

function renderDesign(view, productId) {
  drawDesign(view, productId);
  window.scrollTo(0, 0);
  S.codeHandler = (code) => {
    const s = catalog.find(code);
    if (s) go('find/' + s.productId); else toast('No size has the code ' + code, 'error');
  };
  // Numbers changed by a scan on any phone show here within seconds (not while a change box is open on top).
  const onCat = () => { if (!document.querySelector('.modal-wrap') && !view.querySelector('.article-form')) drawDesign(view, productId); };
  catalog.listeners.add(onCat);
  return () => { S.codeHandler = null; catalog.listeners.delete(onCat); };
}

function drawDesign(view, productId) {
  const d = catalog.designs.get(String(productId));
  if (!d) {
    put(view, h('div', { class: 'card' }, h('p', null, 'This design is not in the product list.'), h('a', { href: '#find', class: 'btn' }, 'Back')));
    return;
  }
  const seeStock = can('stock:view');
  const byColour = new Map();
  for (const s of d.sizes) {
    const k = s.colour || '';
    if (!byColour.has(k)) byColour.set(k, []);
    byColour.get(k).push(s);
  }
  const order = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL', '5XL', '6XL'];
  const rank = (z) => (order.indexOf(z) < 0 ? 99 : order.indexOf(z));
  const prices = d.sizes.map((s) => s.price).filter((p) => p !== null);
  const anyDamaged = seeStock && d.sizes.some((s) => s.damaged > 0);
  const anyNotScanned = seeStock && d.sizes.some((s) => s.ns > 0);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const mrps = d.sizes.filter((s) => s.compareAt > s.price).map((s) => s.compareAt);
  const mrpLo = Math.min(...mrps);
  const mrpHi = Math.max(...mrps);

  const typeBox = can('designs:edit') ? h('div', { class: 'row gap wrap' }, h('span', { class: 'small muted' }, 'Type:'),
    ['Ready to ship', 'Pre-order'].map((t) => h('button', { class: 'chip' + (d.type === t ? ' on' : ''), onclick: () => setType(d, t, view) }, t)))
    : null;

  const tables = [...byColour.entries()].map(([colour, sizes]) => h('div', { class: 'colour-block' },
    colour ? h('h3', null, colour) : null,
    h('div', { class: 'table-wrap' }, h('table', { class: 'table sizes' },
      // In hand and Not scanned come straight after the size, so a phone shows them without swiping the table.
      h('thead', null, h('tr', null, h('th', null, 'Size'),
        seeStock ? [h('th', { class: 'num', title: 'Pieces in hand: scanned, counted or changed by hand' }, 'In hand'),
          anyNotScanned ? h('th', { class: 'num', title: 'Shopify has these, but nobody has scanned them yet' }, 'Not scanned') : null,
          h('th', { class: 'num' }, 'CP Tank'), h('th', { class: 'num' }, 'Kolkata'),
          anyDamaged ? h('th', { class: 'num' }, 'Damaged') : null] : null,
        h('th', { class: 'num' }, 'Price'), h('th', null, 'Code'),
        can('history') || HAND.some(canMove) ? h('th', null, '') : null)),
      h('tbody', null, sizes.sort((a, b) => rank(a.size) - rank(b.size)).map((s) => h('tr', { class: s.onWebsite === 0 && !d.hand ? 'muted' : '' },
        h('td', null, h('span', { class: 'size-pill' }, s.size)),
        seeStock ? [h('td', { class: 'num inhand' }, h('b', null, s.total), ' ', proofMark(s.proof),
            s.placeholder > 0 ? h('div', { class: 'small muted', title: 'Kept on the website so customers can still order' }, '+' + s.placeholder + ' on website') : null),
          anyNotScanned ? h('td', { class: 'num notscanned' }, s.ns || '') : null,
          h('td', { class: 'num' }, s.cp), h('td', { class: 'num' }, s.kol),
          anyDamaged ? h('td', { class: 'num warnc' }, s.damaged || '') : null] : null,
        h('td', { class: 'num' }, money(s.price), s.compareAt > s.price ? h('div', { class: 'small muted' }, h('s', null, money(s.compareAt))) : null),
        h('td', { class: 'mono' }, s.code, s.onWebsite === 0 && !d.hand ? h('div', { class: 'small' }, 'not on website') : null),
        can('history') || HAND.some(canMove) ? h('td', null, h('div', { class: 'row gap nowrap' },
          HAND.some(canMove) ? h('button', { class: 'btn small', onclick: () => changeBySize(s, () => drawDesign(view, productId)) }, 'Change') : null,
          can('history') ? h('button', { class: 'btn small', onclick: () => showHistory(s.code) }, 'History') : null)) : null)))))));

  put(view, 
    h('a', { href: '#find', class: 'back' }, icon('back'), 'All designs'),
    h('section', { class: 'card design-head' },
      h('div', { class: 'design-img' }, d.image ? h('img', { src: shopifyImg(d.image, 600), alt: '' }) : icon('tag')),
      h('div', { class: 'design-info' },
        h('div', { class: 'row gap' }, h('span', { class: 'dno big' }, designNo(d.no)), typeBadge(d.type)),
        h('h2', null, d.title),
        d.hand ? h('div', { class: 'row gap wrap' }, h('span', { class: 'hand-note' }, 'Added by hand · not on the website'),
          can('articles:add') ? h('button', { class: 'btn small', onclick: () => { renderArticleForm(view, d, () => drawDesign(view, productId)); window.scrollTo(0, 0); } }, 'Change') : null) : null,
        h('div', { class: 'price' }, prices.length ? (lo === hi ? money(lo) : money(lo) + ' – ' + money(hi)) : 'No price in the sheet',
          mrps.length ? h('span', { class: 'mrp muted' }, 'MRP ', h('s', null, mrpLo === mrpHi ? money(mrpLo) : money(mrpLo) + ' – ' + money(mrpHi))) : null),
        d.url ? h('a', { href: d.url, target: '_blank', rel: 'noopener', class: 'small' }, icon('globe'), ' See on website') : null,
        typeBox,
        can('labels') ? h('div', { class: 'row gap wrap' },
          h('button', { class: 'btn', onclick: () => { addToLabels(d.sizes.filter((s) => d.hand || s.onWebsite !== 0), 1); toast('Added 1 sticker per size to the sticker list.', 'ok'); } }, icon('print'), '1 sticker per size'),
          seeStock ? h('button', { class: 'btn', title: 'One sticker for each piece in hand and each piece not scanned yet', onclick: () => {
            const list = d.sizes.filter((s) => s.total + (s.ns || 0) > 0);
            if (!list.length) { toast('No pieces for this design.', 'error'); return; }
            addToLabels(list, 'stock');
            toast('Added one sticker per piece (in hand and not scanned yet).', 'ok');
          } }, icon('print'), 'Sticker per piece') : null,
          h('a', { class: 'btn', href: '#stickers' }, 'Open sticker list')) : null,
        seeStock ? h('p', { class: 'small muted legend' }, proofMark('scan', true), proofMark('typed', true), proofMark('manual', true), proofMark('imported', true)) : null,
        anyNotScanned ? h('p', { class: 'small muted' }, 'In hand counts only pieces that were scanned, counted or changed by hand. ',
          h('b', null, 'Not scanned'), ' is what Shopify has that nobody has scanned yet: scan a piece in (Received or a stock count) and it moves to In hand.') : null)),
    tables);
}

// What can be changed by hand from Find, without scanning (a stock count is done by scanning, in Scan).
const HAND = ['RECEIVE', 'RETURN', 'REPAIRED', 'SALE', 'PACK', 'EXCHANGE_OUT', 'DAMAGE', 'TRANSFER', 'ADJUST', 'WRITE_OFF'];

/** Add or take off pieces of one size, or move them between CP Tank and Kolkata, without a code. Marked as a hand change. */
async function changeBySize(s, redraw) {
  const allowed = HAND.filter(canMove);
  const locs = S.me.locations;
  const seeStock = can('stock:view');
  const st = { action: allowed.includes(recall('findChange', '')) ? recall('findChange', '') : allowed[0], location: locs[0], toLocation: locs[1],
    qty: 1, counted: '', damaged: false, note: '' };
  const body = h('div', { class: 'hand-change' });
  const where = (l) => (seeStock ? l + ' (' + (l === locs[0] ? s.cp : s.kol) + ')' : l);
  function draw() {
    const a = ACTIONS[st.action];
    if (st.action === 'ADJUST' && st.counted === '' && seeStock) st.counted = st.location === locs[0] ? s.cp : s.kol;
    put(body,
      h('p', { class: 'small' }, h('span', { class: 'size-pill' }, s.size || '?'), ' ', s.colour || '', ' ', h('span', { class: 'mono' }, s.code),
        seeStock ? h('span', { class: 'muted' }, ' · CP Tank ', s.cp, ' · Kolkata ', s.kol, s.damaged ? ' · damaged ' + s.damaged : '') : null),
      field('What happened', h('select', { class: 'input', onchange: (e) => { st.action = e.target.value; st.counted = ''; remember('findChange', st.action); draw(); } },
        allowed.map((x) => h('option', { value: x, selected: x === st.action }, ACTIONS[x].label)))),
      h('p', { class: 'help' }, a.help),
      st.action === 'TRANSFER' ? h('div', { class: 'row gap wrap' },
        field('From', seg(locs, st.location, (v) => { st.location = v; st.toLocation = locs.find((l) => l !== v); draw(); }, locs.map(where))),
        field('To', seg(locs, st.toLocation, (v) => { st.toLocation = v; st.location = locs.find((l) => l !== v); draw(); })))
        : st.action === 'WRITE_OFF' ? null
          : field('Place', seg(locs, st.location, (v) => { st.location = v; st.counted = ''; draw(); }, locs.map(where))),
      st.action === 'RETURN' ? field('The piece is', seg(['good', 'damaged'], st.damaged ? 'damaged' : 'good', (v) => { st.damaged = v === 'damaged'; draw(); },
        ['Good: back on the shelf', 'Damaged: keep aside'])) : null,
      st.action === 'ADJUST'
        ? field('Pieces at ' + st.location + ' now', h('input', { class: 'input big-num', type: 'number', min: 0, max: 5000, inputmode: 'numeric', value: st.counted,
          oninput: (e) => { st.counted = e.target.value; } }))
        : field(a.dir > 0 ? 'Pieces added' : a.dir < 0 ? 'Pieces taken off' : 'Pieces', h('input', { class: 'input big-num', type: 'number', min: 1, max: 500,
          inputmode: 'numeric', value: st.qty, oninput: (e) => { st.qty = e.target.value; } })),
      field('Note (optional)', h('input', { class: 'input', maxlength: 200, value: st.note, placeholder: st.action === 'PACK' ? 'Order no. or customer' : '',
        oninput: (e) => { st.note = e.target.value; } })),
      h('p', { class: 'small muted' }, 'Saved as a hand change ', proofMark('manual'), '. The website count follows, as with a scan.'));
  }
  draw();
  const clientId = uuid();
  for (;;) {
    const save = await dialog('Change ' + s.code, body, [{ label: 'Save', value: true, kind: 'primary' }, { label: 'Cancel', value: false }]);
    if (!save) return;
    try {
      const p = { code: s.code, action: st.action, location: st.location, method: 'manual', note: st.note.trim(), clientId };
      if (st.action === 'TRANSFER') p.toLocation = st.toLocation;
      if (st.action === 'RETURN') p.damaged = st.damaged;
      if (st.action === 'PACK') p.orderSource = 'Other';
      if (st.action === 'ADJUST') p.counted = Number(st.counted); else p.qty = Number(st.qty);
      const res = await call('move', p);
      catalog.update(res);
      const web = (res.moves || []).map((m) => m.website).filter((w) => w && w !== 'no change');
      toast(ACTIONS[st.action].label + ' saved for ' + s.code + (web.length ? ' · website ' + web.join(', ') : '') +
        (res.forOrders ? ' · given to waiting online orders' : ''), 'ok');
      redraw();
      return;
    } catch (e) {
      toast(e.message, 'error'); // the box opens again with what was typed
    }
  }
}

async function setType(d, type, view) {
  if (d.type === type) return;
  const msg = type === 'Ready to ship'
    ? 'Sizes with no piece in hand will show as sold out on the website (STOCKSHELF removes the 1 it kept for pre-orders). The website name is not changed here.'
    : 'Sizes that run out stay orderable on the website (STOCKSHELF keeps 1 there).';
  const ok = await dialog('Make ' + designNo(d.no) + ' ' + type + '?', h('p', null, msg),
    [{ label: 'Yes, change it', value: true, kind: 'primary' }, { label: 'Cancel', value: false }]);
  if (!ok) return;
  try {
    const res = await call('setDesignType', { productId: d.productId, type });
    toast('Saved.' + (res.website && res.website.length ? ' Website: ' + res.website.join(', ') : ''), 'ok');
    await catalog.refresh();
    drawDesign(view, d.productId);
  } catch (e) {
    toast(e.message, 'error');
  }
}
