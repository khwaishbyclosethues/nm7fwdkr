// Admin: approve "Pre Order" -> "Ready to Ship" renames, the website link and its checks, online orders,
// people and roles, settings, the admin log.
import { h, put, icon, toast, dialog, designNo } from '../ui.js';
import { catalog, call } from '../api.js';
import { S, can } from '../state.js';
import { field, seg } from './scan.js';
import { billSetupChanged } from './bills.js';

const ROLES = {
  Admin: 'Everything, and the only role that adds people, changes roles, settings, the website keys and Sync with Shopify (and makes the website match).',
  Editor: 'Everything else: all scanning and changes, undo of any change, orders, credit notes (cancel too), rename approvals, the website check (to look), adding articles by hand, stickers, reports.',
  Scanner: 'Scans pieces in and out, packs website orders and counts stock. Sees name, size, colour, photo and price, not stock numbers.',
};

/** Who sees the Admin tab: Admins, and Editors for the parts they may use. */
export function canAdminTab() {
  return can('users') || can('website:check') || can('renames:decide') || can('adminlog') || can('codes');
}

export function renderAdmin(view) {
  const box = (show, draw) => {
    if (!show) return null;
    const el = h('section', { class: 'card' });
    draw(el);
    return el;
  };
  // Editors see everything here except people, settings and the Shopify keys.
  const left = [box(can('renames:view'), drawRenames), box(can('website:retry') || can('settings'), drawWebsite),
    box(can('website:check'), drawCheck), box(can('settings'), drawOrders), box(can('settings'), drawBillSettings)];
  const right = [box(can('users'), drawPeople), box(can('codes') || can('settings'), drawMore), box(can('users') || can('adminlog'), drawSafety)];
  put(view, h('div', { class: 'two-col' }, h('div', null, left), h('div', null, right)));
  return null;
}

/* ------------------------------------------------------------------ renames */

async function drawRenames(box) {
  put(box, h('h2', null, 'Rename to Ready to Ship'), h('p', { class: 'muted' }, 'Loading…'));
  let rows;
  try { rows = await call('renames', {}); } catch (e) { box.lastChild.replaceWith(h('p', { class: 'error' }, e.message)); return; }
  const waiting = rows.filter((r) => r.status === 'Waiting');
  const done = rows.filter((r) => r.status !== 'Waiting').slice(0, 10);
  put(box, 
    h('div', { class: 'row between' }, h('h2', null, 'Rename to Ready to Ship'), waiting.length ? h('span', { class: 'badge badge-pre' }, waiting.length + ' waiting') : null),
    h('p', { class: 'help' }, 'A piece of a pre-order design was scanned in. Approving changes the name on the website and makes the design "Ready to ship" in STOCKSHELF. You can edit the new name first.'),
    S.me.website ? S.me.websiteSync ? null : h('p', { class: 'small warnc' }, icon('warn'), ' Sync with Shopify is off, so renames cannot be approved yet (the name on the website would not change).')
      : h('p', { class: 'error small' }, icon('warn'), ' The website is not connected yet, so renames cannot be approved.'),
    waiting.length ? waiting.map((r) => renameItem(r, box)) : h('p', { class: 'muted' }, 'Nothing waiting.'),
    done.length ? h('details', null, h('summary', null, 'Recent decisions'), h('ul', { class: 'plain small' }, done.map((r) =>
      h('li', null, h('b', null, r.status), ' · ', r.suggested, h('span', { class: 'muted' }, ' · ', String(r.decided).slice(0, 16), ' ', String(r.decidedBy).split('@')[0]))))) : null);
}

function renameItem(r, box) {
  const d = catalog.designs.get(String(r.productId));
  const inp = h('input', { class: 'input', value: r.suggested, 'aria-label': 'New name' });
  const decide = async (approve) => {
    if (approve) {
      const ok = await dialog('Rename on the website?', h('div', null, h('p', { class: 'muted' }, r.current), h('p', null, '→ ', h('b', null, inp.value))),
        [{ label: 'Rename', value: true, kind: 'primary' }, { label: 'Cancel', value: false }]);
      if (!ok) return;
    }
    try {
      await call('renameDecide', { id: r.id, approve, title: inp.value });
      toast(approve ? 'Renamed on the website.' : 'Request turned down.', 'ok');
      if (approve) catalog.refresh().catch(() => {});
      drawRenames(box);
    } catch (e) { toast(e.message, 'error'); }
  };
  return h('div', { class: 'rename' },
    h('div', { class: 'small muted' }, d ? designNo(d.no) + ' · ' : '', 'asked by ', String(r.by).split('@')[0], ' · ', String(r.requested).slice(0, 16)),
    h('div', { class: 'small' }, 'Now: ', r.current),
    field('New name', inp),
    h('div', { class: 'row gap' },
      h('button', { class: 'btn primary', disabled: !S.me.website, onclick: () => decide(true) }, icon('check'), 'Approve'),
      h('button', { class: 'btn', onclick: () => decide(false) }, 'Turn down')));
}

/* ------------------------------------------------------------------ website problems */

async function drawWebsite(box) {
  put(box, h('h2', null, 'Website stock'), h('p', { class: 'muted' }, 'Loading…'));
  let rows;
  try { rows = await call('history', { limit: 2000 }); } catch (e) { box.lastChild.replaceWith(h('p', { class: 'error' }, e.message)); return; }
  const bad = rows.filter((r) => String(r.websiteResult).startsWith('error') && !r.undone);
  const retry = async (code) => {
    try {
      const res = await call('retryWebsite', code ? { code } : {});
      const ok = res.filter((x) => String(x.result).startsWith('ok')).length;
      toast(`Tried ${res.length}: ${ok} fixed.`, ok === res.length ? 'ok' : 'error');
      drawWebsite(box);
    } catch (e) { toast(e.message, 'error'); }
  };
  put(box, 
    h('h2', null, 'Website stock'),
    h('p', null, !S.me.website ? h('span', { class: 'error' }, icon('warn'), ' Not connected yet. Stock changes are kept in the sheet; after connecting, run the Website check below to bring the website in line.')
      : S.me.websiteSync ? h('span', { class: 'ok' }, icon('check'), ' Connected, sync on: website stock changes with every scan.')
        : h('span', null, icon('globe'), ' Connected, sync off: STOCKSHELF reads website orders but changes nothing on Shopify.')),
    S.me.website ? syncSwitch(box) : null,
    can('settings') ? connectForm(box) : S.me.website ? null : h('p', { class: 'small muted' }, 'An Admin connects the website.'),
    bad.length ? [
      h('p', null, bad.length + ' change(s) did not reach the website.'),
      h('ul', { class: 'plain small' }, bad.slice(0, 30).map((r) => h('li', null, h('span', { class: 'mono' }, r.code), ' ', r.change > 0 ? '+' + r.change : r.change, ' · ',
        String(r.time).slice(5, 16), h('div', { class: 'error' }, r.websiteResult), h('button', { class: 'btn small', onclick: () => retry(r.code) }, 'Try again')))),
      h('button', { class: 'btn primary', onclick: () => retry(null) }, icon('sync'), 'Try all again'),
    ] : h('p', { class: 'muted' }, 'No problems.'));
}

/**
 * Sync with Shopify: off after connecting. While off, nothing is written to Shopify (stock, orders marked shipped,
 * new names). Admins turn it on once, and it stays on until an Admin turns it off.
 */
function syncSwitch(box) {
  const on = !!S.me.websiteSync;
  const mine = can('website:sync');
  const sw = h('button', { class: 'switch' + (on ? ' on' : ''), role: 'switch', 'aria-checked': String(on), disabled: !mine,
    'aria-label': 'Sync with Shopify', onclick: async () => {
      const want = !on;
      const ok = await dialog(want ? 'Turn on Sync with Shopify?' : 'Turn off Sync with Shopify?', want
        ? h('div', null, h('p', null, 'From now on every scan, sale, return and stock count changes the stock on the website too, ',
          'orders are marked shipped in Shopify when packed with an India Post number, and approved names go to the website.'),
        h('p', null, 'Sizes changed while sync was off are not sent one by one. The website check runs next: press ', h('b', null, 'Make the website match'),
          ' so Shopify has exactly STOCKSHELF\'s numbers.'))
        : h('p', null, 'STOCKSHELF will stop changing Shopify: stock, shipped orders and names stay as they are on the website. ' +
          'Website orders still come in, and the check still runs every hour.'),
      [{ label: want ? 'Turn on' : 'Turn off', value: true, kind: 'primary' }, { label: 'Cancel', value: false }]);
      if (!ok) return;
      sw.disabled = true;
      try {
        const res = await call('websiteSync', { on: want });
        S.me.websiteSync = res.on;
        toast(res.on ? 'Sync with Shopify is on.' : 'Sync with Shopify is off.', 'ok');
        drawWebsite(box);
        if (checkBox) drawCheck(checkBox, res.on);
      } catch (e) { toast(e.message, 'error'); sw.disabled = false; }
    } }, h('span', { class: 'knob' }));
  return h('div', { class: 'sync-row' },
    h('div', { class: 'row gap' }, sw, h('b', null, 'Sync with Shopify: ', on ? 'On' : 'Off')),
    h('p', { class: 'help' }, on ? 'STOCKSHELF changes the website\'s stock with every scan and marks packed orders shipped.'
      : 'Nothing is sent to Shopify. Website orders still come in, and the website check still runs every hour, so you can see what differs.',
    mine ? '' : ' Only an Admin can turn this ' + (on ? 'off.' : 'on.')));
}

/** Where the Admin pastes the Shopify app's two keys. They go straight to the sheet's script and are never shown again. */
function connectForm(box) {
  const id = h('input', { class: 'input mono', autocomplete: 'off', spellcheck: 'false', placeholder: 'Client ID' });
  const secret = h('input', { class: 'input mono', type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'Client secret' });
  const go = h('button', { class: 'btn primary', onclick: async () => {
    go.disabled = true;
    try {
      const res = await call('connectShopify', { clientId: id.value, clientSecret: secret.value });
      secret.value = '';
      S.me.website = true;
      S.me.websiteSync = !!res.sync;
      const warn = [];
      if (res.missingScopes.length) warn.push('The app is missing these permissions: ' + res.missingScopes.join(', ') + '. Add them to the app version, release it, then connect again.');
      if (res.location !== 'ok') warn.push(res.location);
      if (res.orders !== 'ok') warn.push('Orders cannot be read yet (' + res.orders + '). Check step 3 (protected customer data) and the order permissions.');
      toast(warn.length ? 'Connected, but: ' + warn.join(' ') : 'Website connected. Sync with Shopify is off until an Admin turns it on.', warn.length ? 'error' : 'ok');
      drawWebsite(box);
    } catch (e) {
      toast(e.message, 'error');
    }
    go.disabled = false;
  } }, icon('globe'), 'Connect');
  const steps = h('ol', { class: 'small steps' },
    h('li', null, 'Shopify admin → ', h('b', null, 'Settings → Apps → Develop apps'), ' → ', h('b', null, 'Build apps in Dev Dashboard'), '. Create an app called STOCKSHELF.'),
    h('li', null, 'Create a version with the scopes ', h('span', { class: 'mono' }, 'read_products, write_products, read_inventory, write_inventory, read_locations, ' +
      'read_orders, read_merchant_managed_fulfillment_orders, write_merchant_managed_fulfillment_orders'), ', and release it.'),
    h('li', null, 'In the app\'s ', h('b', null, 'Settings → Access requests → Protected customer data access'), ', request ', h('b', null, 'protected customer data'),
      ' (level 1 is enough: STOCKSHELF reads orders, not names or addresses).'),
    h('li', null, h('b', null, 'Install'), ' the app on the Khwaish store.'),
    h('li', null, 'Open the app\'s ', h('b', null, 'Settings'), ', copy the Client ID and Client secret into the boxes below. Never send the secret in a chat or an email.'));
  const form = h('div', { class: 'connect' }, steps, id, secret, go,
    h('p', { class: 'help' }, 'The secret is checked with Shopify and saved inside your sheet\'s script. It is never shown again, here or anywhere.'));
  return S.me.website ? h('details', null, h('summary', null, 'Change the Shopify keys'), form) : form;
}

/* ------------------------------------------------------------------ website check */

let checkBox = null;

/**
 * The website check: STOCKSHELF compares every size with Shopify by itself every hour (and when asked). The
 * differences are listed here; an Admin presses Fix, and only while Sync with Shopify is on.
 */
async function drawCheck(box, runNow) {
  checkBox = box;
  const go = h('button', { class: 'btn', disabled: !S.me.website, onclick: () => run() }, icon('globe'), 'Check now');
  const help = h('p', { class: 'help' }, 'Compares every size\'s count on the website with STOCKSHELF\'s (pieces in hand, plus what is kept for pre-orders). ' +
    'It runs by itself every hour; nothing changes on Shopify until an Admin presses Make the website match.');
  if (runNow) { run(); return; }
  put(box, h('h2', null, 'Website check'), help, S.me.website ? h('p', { class: 'muted' }, 'Loading the last check…') : null, go);
  if (!S.me.website) return;
  let last = null;
  try { last = await call('websiteCheckLast', {}); } catch (e) { last = null; }
  if (checkBox !== box || !box.isConnected) return;
  if (last) show(last, true); else put(box, h('h2', null, 'Website check'), help, h('p', { class: 'muted' }, 'No check yet: the first one runs within the hour.'), go);

  async function run() {
    put(box, h('h2', null, 'Website check'), h('p', { class: 'muted' }, 'Checking every size (this takes a little while)…'));
    let res;
    try { res = await call('websiteCheck', {}); } catch (e) { toast(e.message, 'error'); drawCheck(box); return; }
    show(res, false);
  }

  function show(res, saved) {
    const counts = res.mismatches.filter((m) => m.kind === 'count');
    const pre = res.mismatches.filter((m) => m.kind === 'preorder');
    const fixer = can('website:sync');
    put(box, h('h2', null, 'Website check'),
      h('p', null, res.checked, ' sizes checked ', saved ? 'by itself ' : '', 'at ', String(res.at).slice(11, 16),
        String(res.at).slice(0, 10) !== new Date().toISOString().slice(0, 10) ? ' on ' + String(res.at).slice(0, 10) : '', '. ',
        counts.length || pre.length ? '' : h('span', { class: 'ok' }, icon('check'), ' Shopify and STOCKSHELF are the same.')),
      (counts.length || pre.length) && !fixer ? h('p', { class: 'small muted' }, 'An Admin makes the website match.') : null,
      (counts.length || pre.length) && fixer && !S.me.websiteSync ? h('p', { class: 'small warnc' }, icon('warn'),
        ' Sync with Shopify is off: turn it on (above) to make the website match.') : null,
      counts.length ? group('Counts that differ', 'The website shows a different number from the pieces STOCKSHELF has.', counts) : null,
      pre.length ? group('Pre-order sizes shown as sold out', 'STOCKSHELF keeps 1 on the website for pre-order sizes, so customers can order them. ' +
        'Making these match makes them orderable again. Leave them if they are sold out on purpose.', pre) : null,
      res.more ? h('p', { class: 'small muted' }, '…and ', res.more, ' more. Fix these, then check again.') : null,
      h('button', { class: 'btn small', onclick: () => run() }, icon('sync'), 'Check now'));
  }

  function group(title, help, list) {
    const fixer = can('website:sync');
    const pick = new Set(list.map((m) => m.code));
    const btn = fixer ? h('button', { class: 'btn primary', disabled: !S.me.websiteSync }, 'Make the website match (' + pick.size + ')') : null;
    const refresh = () => { if (btn) { btn.textContent = 'Make the website match (' + pick.size + ')'; btn.disabled = !pick.size || !S.me.websiteSync; } };
    if (btn) btn.addEventListener('click', async () => {
      const codes = [...pick];
      const ok = await dialog('Change ' + codes.length + ' sizes on the website?', h('p', null, 'Each size\'s website count is set to STOCKSHELF\'s number. This is noted in each size\'s history.'),
        [{ label: 'Change them', value: true, kind: 'primary' }, { label: 'Cancel', value: false }]);
      if (!ok) return;
      btn.disabled = true;
      let fixed = 0, bad = 0;
      for (let i = 0; i < codes.length; i += 100) {
        try {
          const out = await call('websiteFix', { codes: codes.slice(i, i + 100) });
          out.forEach((x) => { if (String(x.result).startsWith('ok')) fixed++; else bad++; });
        } catch (e) { toast(e.message, 'error'); break; }
      }
      toast(`${fixed} size${fixed === 1 ? '' : 's'} changed on the website${bad ? ', ' + bad + ' could not be' : ''}.`, bad ? 'error' : 'ok');
      drawCheck(box, true);
    });
    return h('div', { class: 'check-group' },
      h('h3', null, title, ' ', h('span', { class: 'badge badge-pre' }, list.length)),
      h('p', { class: 'help' }, help),
      h('div', { class: 'table-wrap check-table' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, fixer ? h('th', null, '') : null, h('th', null, 'Code'), h('th', null, 'Design'), h('th', { class: 'num' }, 'STOCKSHELF'), h('th', { class: 'num' }, 'Website'))),
        h('tbody', null, list.map((m) => h('tr', null,
          fixer ? h('td', null, h('input', { type: 'checkbox', checked: true, 'aria-label': 'Change ' + m.code,
            onchange: (e) => { if (e.target.checked) pick.add(m.code); else pick.delete(m.code); refresh(); } })) : null,
          h('td', { class: 'mono' }, m.code), h('td', { class: 'small' }, m.title, ' · ', [m.colour, m.size].filter(Boolean).join(' · ')),
          h('td', { class: 'num' }, h('b', null, m.expected)), h('td', { class: 'num' }, m.website)))))),
      btn);
  }
}

/* ------------------------------------------------------------------ online orders */

function drawOrders(box) {
  const st = S.me.settings;
  const from = h('input', { class: 'input', value: st['Online orders from'] || '', placeholder: '2026-12-12 22:53' });
  const sheet = h('input', { class: 'input mono', value: st['Barcode sheet ID'] || '', placeholder: 'Paste the Barcode COD sheet link' });
  const low = h('input', { class: 'input num-in', type: 'number', min: 0, max: 50, value: st['Low stock at'] === undefined ? 1 : st['Low stock at'] });
  const save = h('button', { class: 'btn primary', onclick: async () => {
    save.disabled = true;
    try {
      S.me.settings = await call('settingsSave', { values: { 'Online orders from': from.value.trim(), 'Barcode sheet ID': sheet.value.trim(), 'Low stock at': low.value } });
      toast('Saved.', 'ok');
      drawOrders(box);
    } catch (e) { toast(e.message, 'error'); save.disabled = false; }
  } }, 'Save');
  put(box,
    h('h2', null, 'Online orders'),
    h('p', { class: 'help' }, 'Website orders placed from this time on take their pieces off CP Tank as soon as they come in (checked every 5 minutes). ' +
      'It should be the time the starting stock was taken from the website.'),
    field('Online orders from (India time)', from),
    h('p', { class: 'help' }, 'The Barcode COD sheet gives STOCKSHELF the India Post numbers and the customer\'s name, city and payment for packing. ' +
      'STOCKSHELF only reads it, and keeps none of it.'),
    field('Barcode sheet', sheet),
    h('p', { class: 'help' }, 'Reports list sizes that sell and have this many pieces or fewer left as "running low".'),
    field('Low stock at', low),
    save);
}

/* ------------------------------------------------------------------ shipping bills */

async function drawBillSettings(box) {
  put(box, h('h2', null, 'Shipping bills'), h('p', { class: 'muted' }, 'Loading…'));
  let setup;
  try { setup = await call('billSetup'); } catch (e) { put(box, h('h2', null, 'Shipping bills'), h('p', { class: 'error' }, e.message)); return; }
  const ref = h('input', { class: 'input mono', value: setup.ref, maxlength: 40, 'aria-label': 'REF number' });
  const name = h('input', { class: 'input', value: setup.sender.name, maxlength: 80, 'aria-label': 'Sender name' });
  const addr = h('textarea', { class: 'input', rows: 3, value: setup.sender.address, maxlength: 300, 'aria-label': 'Sender address' });
  const phone = h('input', { class: 'input', type: 'tel', value: setup.sender.phone, maxlength: 40, 'aria-label': 'Sender phone' });
  const save = h('button', { class: 'btn primary', onclick: async () => {
    save.disabled = true;
    try {
      S.me.settings = await call('settingsSave', { values: { 'Bill REF number': ref.value, 'Bill sender name': name.value,
        'Bill sender address': addr.value, 'Bill sender phone': phone.value } });
      billSetupChanged();
      toast('Saved. New bills use it.', 'ok');
      drawBillSettings(box);
    } catch (e) { toast(e.message, 'error'); save.disabled = false; }
  } }, 'Save');
  const pins = h('textarea', { class: 'input mono', rows: 4, placeholder: '400001, 400002, 110001 …', 'aria-label': '24 SP pincodes', spellcheck: 'false' });
  const send = async (mode) => {
    if (mode === 'replace') {
      const ok = await dialog('Replace the whole list?', h('p', null, 'The ' + setup.sp24.length + ' pincodes on the list now are taken off, and only the pincodes you pasted stay.'),
        [{ label: 'Replace', value: true, kind: 'danger' }, { label: 'Go back', value: false }]);
      if (!ok) return;
    }
    try {
      const r = await call('sp24Save', { text: pins.value, mode });
      billSetupChanged();
      toast(r.pasted + ' pincodes in what you pasted. The list now has ' + r.count + '.', 'ok');
      drawBillSettings(box);
    } catch (e) { toast(e.message, 'error'); }
  };
  put(box,
    h('h2', null, 'Shipping bills'),
    h('p', { class: 'help' }, 'What every bill in the Bills tab prints at the top and in "From / Sender".'),
    field('REF number (the same on every bill)', ref),
    field('Sender name', name),
    field('Sender address', addr),
    field('Sender phone', phone),
    save,
    h('hr'),
    h('h3', null, '24 SP pincodes'),
    h('p', { class: 'help' }, 'A bill to one of these pincodes gets the "24 SP" badge (Speed Post, delivered in 24 hours). ',
      h('b', null, setup.sp24.length ? setup.sp24.length + ' pincodes on the list.' : 'The list is empty.'),
      ' Paste pincodes in any form (commas, spaces, one per line, or copied from a sheet): only 6-digit numbers count. ',
      'They are kept in the SS_SP24 tab of the master sheet.'),
    pins,
    h('div', { class: 'row gap wrap' },
      h('button', { class: 'btn primary', onclick: () => send('add') }, icon('plus'), 'Add these'),
      h('button', { class: 'btn', onclick: () => send('remove') }, icon('minus'), 'Take these off'),
      h('button', { class: 'btn ghost', onclick: () => send('replace') }, 'Replace the whole list')),
    setup.sp24.length ? h('details', { class: 'small' }, h('summary', null, 'See the list'),
      h('p', { class: 'mono sb-pins' }, setup.sp24.join(', '))) : null);
}

/* ------------------------------------------------------------------ safety and the admin log */

function drawSafety(box) {
  const v = S.me.apiVersion;
  put(box,
    h('h2', null, icon('shield'), ' Safety'),
    h('ul', { class: 'plain small safety' },
      h('li', null, 'Keep the master sheet shared with the owner only (General access: ', h('b', null, 'Restricted'), '). Staff never need the sheet: they use STOCKSHELF.'),
      h('li', null, 'Turn on 2-step verification for every Google account that owns or edits the sheets, and for GitHub.'),
      v ? h('li', null, 'Website link uses Shopify version ', h('b', null, v.version), '. Shopify keeps it working until about ', h('b', null, v.until), ': update it before then.') : null),
    can('users') ? h('button', { class: 'btn danger', onclick: async () => {
      const ok = await dialog('Sign everyone out?', h('p', null, 'Everyone, you included, must sign in with Google again. Use this if a phone is lost or someone left.'),
        [{ label: 'Sign everyone out', value: true, kind: 'danger' }, { label: 'Cancel', value: false }]);
      if (!ok) return;
      try { await call('signOutEveryone', {}); toast('Everyone is signed out.', 'ok'); } catch (e) { toast(e.message, 'error'); }
    } }, icon('logout'), 'Sign everyone out') : null,
    can('adminlog') ? [h('hr'),
      h('details', { ontoggle: (e) => { if (e.target.open) loadLog(); } }, h('summary', null, 'Admin log: who changed settings, people, the website and credit notes'), logBox)] : null);

  async function loadLog() {
    put(logBox, h('p', { class: 'muted' }, 'Loading…'));
    try {
      const rows = await call('adminLog', { limit: 300 });
      put(logBox, rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'Who'), h('th', null, 'What'), h('th', null, 'Details'))),
        h('tbody', null, rows.map((r) => h('tr', null, h('td', { class: 'nowrap small' }, String(r.time).slice(0, 16)),
          h('td', { class: 'small' }, String(r.user).split('@')[0]), h('td', null, r.what), h('td', { class: 'small' }, r.details))))))
        : h('p', { class: 'muted' }, 'Nothing yet.'));
    } catch (e) { put(logBox, h('p', { class: 'error' }, e.message)); }
  }
}
const logBox = h('div');

/* ------------------------------------------------------------------ people */

async function drawPeople(box) {
  put(box, h('h2', null, 'People'), h('p', { class: 'muted' }, 'Loading…'));
  let users;
  try { users = await call('users', {}); } catch (e) { box.lastChild.replaceWith(h('p', { class: 'error' }, e.message)); return; }
  const save = async (u) => {
    try {
      await call('userSave', u);
      toast('Saved.', 'ok');
      drawPeople(box);
    } catch (e) { toast(e.message, 'error'); }
  };
  put(box, 
    h('div', { class: 'row between' }, h('h2', null, 'People'), h('button', { class: 'btn primary small', onclick: () => editUser(null, save) }, icon('plus'), 'Add person')),
    h('p', { class: 'help' }, 'Everyone signs in with their own Gmail. Only people listed here can use STOCKSHELF.'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', null, h('tr', null, h('th', null, 'Name'), h('th', null, 'Gmail'), h('th', null, 'Role'), h('th', null, ''), h('th', null, ''))),
      h('tbody', null, users.map((u) => h('tr', { class: u.active ? '' : 'muted' },
        h('td', null, u.name), h('td', { class: 'small' }, u.email), h('td', null, u.role),
        h('td', { class: 'small' }, u.active ? 'Active' : 'Switched off'),
        h('td', null, h('button', { class: 'btn small', onclick: () => editUser(u, save) }, 'Edit'))))))),
    h('details', null, h('summary', null, 'What each role can do'), h('ul', { class: 'plain small' },
      Object.entries(ROLES).map(([r, t]) => h('li', null, h('b', null, r), ': ', t)))));
}

async function editUser(u, save) {
  const st = { email: u ? u.email : '', name: u ? u.name : '', role: u ? u.role : 'Scanner', active: u ? u.active : true };
  const roleBox = h('div');
  const help = h('p', { class: 'help' });
  const drawRole = () => {
    put(roleBox, seg(Object.keys(ROLES), st.role, (v) => { st.role = v; drawRole(); }));
    help.textContent = ROLES[st.role];
  };
  drawRole();
  const body = h('div', null,
    field('Gmail', h('input', { class: 'input', type: 'email', value: st.email, disabled: !!u, placeholder: 'name@gmail.com', oninput: (e) => { st.email = e.target.value; } })),
    field('Name', h('input', { class: 'input', value: st.name, oninput: (e) => { st.name = e.target.value; } })),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Role'), roleBox), help,
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.active, onchange: (e) => { st.active = e.target.checked; } }), ' Can sign in'));
  const ok = await dialog(u ? 'Edit ' + u.name : 'Add a person', body, [{ label: 'Save', value: true, kind: 'primary' }, { label: 'Cancel', value: false }]);
  if (ok) save(st);
}

/* ------------------------------------------------------------------ more */

function drawMore(box) {
  const def = S.me.settings['Default design type'] || 'Ready to ship';
  put(box, 
    h('h2', null, 'Products and codes'),
    h('p', { class: 'help' }, 'New products on the website get their codes every night at about 11:30 pm. Press this to do it now: a product added today gets its codes at once.'),
    h('button', { class: 'btn', onclick: async (e) => {
      e.target.disabled = true;
      try {
        const res = await call('refreshCodes', {});
        await catalog.refresh();
        toast(`${res.newDesigns} new designs, ${res.newSizes} new sizes (from ${res.from === 'Shopify' ? 'the website' : 'the Products tab'}).`, 'ok');
      } catch (err) { toast(err.message, 'error'); }
      e.target.disabled = false;
    } }, icon('sync'), 'Check for new products'),
    can('settings') ? [h('hr'),
      field('New designs with no "pre order" or "ready to ship" in the name or tags count as',
        seg(['Ready to ship', 'Pre-order'], def, async (v) => {
          try {
            S.me.settings = await call('settingsSave', { values: { 'Default design type': v } });
            toast('Saved. This applies to designs added from now on; change older ones in Find.', 'ok');
            drawMore(box);
          } catch (e) { toast(e.message, 'error'); }
        }))] : null,
    h('p', { class: 'help' }, 'To change one design, open it in Find and tap its type.'),
    h('hr'),
    h('p', { class: 'small muted' }, 'Everything STOCKSHELF knows is in the master product sheet, in the tabs whose names start with SS_. That sheet is the only copy.'));
}
