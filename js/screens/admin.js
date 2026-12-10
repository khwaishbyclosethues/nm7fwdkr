// Admin: approve "Pre Order" -> "Ready to Ship" renames, fix website problems, people and roles, settings.
import { h, put, clear, icon, toast, dialog, designNo } from '../ui.js';
import { catalog, call } from '../api.js';
import { S, can } from '../state.js';
import { field, seg } from './scan.js';

const ROLES = {
  Admin: 'Everything: people and roles, rename approvals, undo, settings.',
  Editor: 'All scanning, hand corrections, stickers, reports and history.',
  Tailor: 'Sees pre-order sizes to make; scans finished pieces in.',
  Scanner: 'Scans pieces in and out and counts stock. Sees name, size, colour, photo and price, not stock numbers.',
};

export function renderAdmin(view) {
  const renames = h('section', { class: 'card' });
  const website = h('section', { class: 'card' });
  const people = h('section', { class: 'card' });
  const more = h('section', { class: 'card' });
  put(view, h('div', { class: 'two-col' }, h('div', null, renames, website), h('div', null, people, more)));
  drawRenames(renames);
  drawWebsite(website);
  drawPeople(people);
  drawMore(more);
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
    S.me.website ? null : h('p', { class: 'error small' }, icon('warn'), ' The website is not connected yet, so renames cannot be approved.'),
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
    h('p', null, S.me.website ? h('span', { class: 'ok' }, icon('check'), ' Connected: website stock changes with every scan.')
      : h('span', { class: 'error' }, icon('warn'), ' Not connected yet. Stock changes are kept in the sheet only, and are not sent to the website later.')),
    connectForm(box),
    bad.length ? [
      h('p', null, bad.length + ' change(s) did not reach the website.'),
      h('ul', { class: 'plain small' }, bad.slice(0, 30).map((r) => h('li', null, h('span', { class: 'mono' }, r.code), ' ', r.change > 0 ? '+' + r.change : r.change, ' · ',
        String(r.time).slice(5, 16), h('div', { class: 'error' }, r.websiteResult), h('button', { class: 'btn small', onclick: () => retry(r.code) }, 'Try again')))),
      h('button', { class: 'btn primary', onclick: () => retry(null) }, icon('sync'), 'Try all again'),
    ] : h('p', { class: 'muted' }, 'No problems.'));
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
      const warn = [];
      if (res.missingScopes.length) warn.push('The app is missing these permissions: ' + res.missingScopes.join(', ') + '. Add them to the app version, release it, then connect again.');
      if (res.location !== 'ok') warn.push(res.location);
      toast(warn.length ? 'Connected, but: ' + warn.join(' ') : 'Website connected.', warn.length ? 'error' : 'ok');
      drawWebsite(box);
    } catch (e) {
      toast(e.message, 'error');
    }
    go.disabled = false;
  } }, icon('globe'), 'Connect');
  const steps = h('ol', { class: 'small steps' },
    h('li', null, 'Shopify admin → ', h('b', null, 'Settings → Apps → Develop apps'), ' → ', h('b', null, 'Build apps in Dev Dashboard'), '. Create an app called STOCKSHELF.'),
    h('li', null, 'Create a version with the scopes ', h('span', { class: 'mono' }, 'read_products, write_products, read_inventory, write_inventory, read_locations'), ', and release it.'),
    h('li', null, h('b', null, 'Install'), ' the app on the Khwaish store.'),
    h('li', null, 'Open the app\'s ', h('b', null, 'Settings'), ', copy the Client ID and Client secret into the boxes below.'));
  const form = h('div', { class: 'connect' }, steps, id, secret, go,
    h('p', { class: 'help' }, 'The secret is checked with Shopify and saved inside your sheet\'s script. It is never shown again, here or anywhere.'));
  return S.me.website ? h('details', null, h('summary', null, 'Change the Shopify keys'), form) : form;
}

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
    h('p', { class: 'help' }, 'New products on the website get their codes every night at about 11:30 pm, after the product sheet refresh. Press this to do it now.'),
    h('button', { class: 'btn', onclick: async (e) => {
      e.target.disabled = true;
      try {
        const res = await call('refreshCodes', {});
        await catalog.refresh();
        toast(`${res.newDesigns} new designs, ${res.newSizes} new sizes.`, 'ok');
      } catch (err) { toast(err.message, 'error'); }
      e.target.disabled = false;
    } }, icon('sync'), 'Check for new products'),
    h('hr'),
    field('New designs with no "pre order" or "ready to ship" in the name or tags count as',
      seg(['Ready to ship', 'Pre-order'], def, async (v) => {
        try {
          S.me.settings = await call('settingsSave', { values: { 'Default design type': v } });
          toast('Saved. This applies to designs added from now on; change older ones in Find.', 'ok');
          drawMore(box);
        } catch (e) { toast(e.message, 'error'); }
      })),
    h('p', { class: 'help' }, 'To change one design, open it in Find and tap its type.'),
    h('hr'),
    h('p', { class: 'small muted' }, 'Everything STOCKSHELF knows is in the master product sheet, in the tabs whose names start with SS_. That sheet is the only copy: keep its sharing limited to the owner.'));
}
