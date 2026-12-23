// Pieces used on more than one screen.
import { h, put, icon, proofMark, money, designNo, shopifyImg, dialog } from './ui.js';
import { call } from './api.js';
import { can, ACTIONS, AUTO_ACTIONS } from './state.js';

export function typeBadge(type) {
  if (!type) return null;
  const pre = type === 'Pre-order';
  return h('span', { class: 'badge ' + (pre ? 'badge-pre' : 'badge-ready') }, pre ? 'Pre-order' : 'Ready to ship');
}

export function locKey(location) {
  return location === 'Kolkata' ? 'kol' : 'cp';
}

/** Stock numbers with the proof symbol, for people allowed to see them. */
export function stockLine(s) {
  if (!can('stock:view') || s.total === null || s.total === undefined) return null;
  return h('div', { class: 'stockline' },
    h('span', null, 'CP Tank ', h('b', null, s.cp)),
    h('span', null, 'Kolkata ', h('b', null, s.kol)),
    h('span', { class: 'stock-total' }, 'Total ', h('b', null, s.total), ' ', proofMark(s.proof)),
    s.ns > 0 ? h('span', { class: 'notscanned small', title: 'Shopify has these, but nobody has scanned them yet. They are not counted in hand.' },
      s.ns + ' not scanned') : null,
    s.placeholder > 0 ? h('span', { class: 'muted small', title: 'Kept on the website so customers can still order' },
      '+' + s.placeholder + ' kept on website') : null,
    s.damaged > 0 ? h('span', { class: 'warnc small', title: 'Damaged pieces kept aside: not on the shelf or the website' },
      s.damaged + ' damaged') : null);
}

export function priceLine(s) {
  if (s.price === null || s.price === undefined || s.price === '') return h('div', { class: 'price muted' }, 'No price in the sheet');
  return h('div', { class: 'price' }, money(s.price),
    s.compareAt && s.compareAt > s.price ? h('span', { class: 'mrp muted' }, 'MRP ', h('s', null, money(s.compareAt))) : null);
}

/** The price on one line of a list: "₹2,499 · MRP ₹3,299" (MRP crossed out), or nothing when there is no price. */
export function priceSmall(s) {
  if (!s || s.price === null || s.price === undefined || s.price === '') return null;
  return h('div', { class: 'small price-sm' }, h('b', null, money(s.price)),
    s.compareAt && s.compareAt > s.price ? h('span', { class: 'muted' }, ' · MRP ', h('s', null, money(s.compareAt))) : null);
}

/** The details shown when a piece is scanned: photo, name, colour, size, price, stock. */
export function productCard(s, extra) {
  const d = s.design || {};
  return h('div', { class: 'pcard' },
    h('div', { class: 'pcard-img' }, s.image ? h('img', { src: shopifyImg(s.image, 360), alt: '', loading: 'lazy' }) : icon('tag')),
    h('div', { class: 'pcard-body' },
      h('div', { class: 'pcard-top' }, h('span', { class: 'dno' }, designNo(d.no)), typeBadge(d.type),
        s.onWebsite === 0 ? h('span', { class: 'badge badge-off' }, 'Not on website') : null),
      h('div', { class: 'pcard-title' }, d.title || '(no name)'),
      h('div', { class: 'pcard-variant' },
        h('span', { class: 'size-pill' }, s.size || '?'), s.colour ? h('span', null, s.colour) : null),
      priceLine(s),
      h('div', { class: 'code mono' }, s.code),
      stockLine(s),
      extra || null));
}

/** A size's past changes, newest first. */
export async function showHistory(code) {
  const box = h('div', { class: 'history-box' }, h('p', { class: 'muted' }, 'Loading…'));
  const open = dialog('Changes to ' + code, box);
  try {
    const rows = await call('history', { code, limit: 100 });
    put(box, rows.length ? historyTable(rows, { compact: true }) : h('p', { class: 'muted' }, 'No changes yet.'));
  } catch (e) {
    put(box, h('p', { class: 'error' }, e.message));
  }
  return open;
}

export function actionName(a) {
  if (AUTO_ACTIONS[a]) return AUTO_ACTIONS[a];
  return ACTIONS[a] ? ACTIONS[a].label : a;
}

export function websiteCell(r) {
  const res = String(r.websiteResult || '');
  if (!res || res === 'no change') return h('span', { class: 'muted' }, '—');
  const bad = res.startsWith('error');
  return h('span', { class: bad ? 'error' : 'muted', title: res },
    bad ? icon('warn') : icon('globe'), ' ', r.websiteChange ? (r.websiteChange > 0 ? '+' : '') + r.websiteChange + ' ' : '',
    res.replace(/^ok: /, ''));
}

export function historyTable(rows, opts = {}) {
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', null, h('tr', null,
      h('th', null, 'When'), h('th', null, 'Who'), h('th', null, 'What'),
      opts.compact ? null : h('th', null, 'Code'), opts.compact ? null : h('th', null, 'Design'),
      h('th', null, 'Place'), h('th', { class: 'num' }, 'Change'), h('th', { class: 'num' }, 'After'),
      h('th', null, 'How'), h('th', null, 'Note'), h('th', null, 'Website'),
      opts.onUndo ? h('th', null, '') : null)),
    h('tbody', null, rows.map((r) => h('tr', { class: r.undone ? 'undone' : '' },
      h('td', { class: 'nowrap' }, String(r.time).slice(5, 16)),
      h('td', { title: r.user }, String(r.user).split('@')[0]),
      h('td', null, actionName(r.action), r.undone ? h('div', { class: 'small muted' }, r.undone) : null),
      opts.compact ? null : h('td', { class: 'mono' }, r.code),
      opts.compact ? null : h('td', null, r.design, r.variant ? h('div', { class: 'small muted' }, r.variant) : null),
      h('td', null, r.location),
      h('td', { class: 'num ' + (r.change > 0 ? 'plus' : r.change < 0 ? 'minus' : '') }, r.change > 0 ? '+' + r.change : r.change),
      h('td', { class: 'num' }, r.totalAfter),
      h('td', null, r.method === 'auto' ? h('span', { class: 'small muted', title: 'Done by STOCKSHELF itself' }, 'auto') : proofMark(r.method)),
      h('td', { class: 'small' }, r.note),
      h('td', { class: 'small' }, websiteCell(r)),
      opts.onUndo ? h('td', null, r.canUndo && !r.undone && r.action !== 'UNDO'
        ? h('button', { class: 'btn small', onclick: () => opts.onUndo(r) }, icon('undo'), 'Undo') : null) : null)))));
}
