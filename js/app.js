// STOCKSHELF: start-up, sign-in, the tab bar and moving between screens.
import { h, put, add, clear, icon, toast, dialog } from './ui.js';
import { call, me, cachedMe, catalog, queue, live, currentUser, setCredential, signOut, renderGoogleButton, SignInNeeded, onSignIn } from './api.js';
import { S, can, go, recall } from './state.js';
import { listenForWedge } from './scanner.js';
import { renderScan, stopCamera } from './screens/scan.js';
import { renderFind } from './screens/find.js';
import { renderOrders } from './screens/orders.js';
import { renderCredit } from './screens/credit.js';
import { renderBills, dropBills } from './screens/bills.js';
import { renderSell } from './screens/sell.js';
import { renderLabels } from './screens/labels.js';
import { renderReports } from './screens/reports.js';
import { renderAdmin, canAdminTab } from './screens/admin.js';

const CFG = window.STOCKSHELF || {};
const root = document.getElementById('app');
let cleanup = null;

/* ------------------------------------------------------------------ sign-in */

let onSignInScreen = false;
// Google's button hands the sign-in back here: leave the sign-in screen and open STOCKSHELF.
onSignIn(() => {
  if (!onSignInScreen) return; // a quiet renewal while STOCKSHELF is open: nothing to do
  onSignInScreen = false;
  start();
});

function showSignIn(message) {
  onSignInScreen = true;
  live.stop();
  stopCamera();
  if (cleanup) { cleanup(); cleanup = null; }
  const btn = h('div', { class: 'gbtn' });
  const err = h('p', { class: 'error', role: 'alert' }, message || '');
  const dev = CFG.DEV_LOGIN ? h('form', { class: 'dev-login', onsubmit: (e) => {
    e.preventDefault();
    const email = e.target.email.value.trim();
    if (email) setCredential('tok:' + email);
  } }, h('p', { class: 'small muted' }, 'Test mode: sign in as'),
  h('input', { class: 'input', name: 'email', type: 'email', placeholder: 'name@example.com', 'aria-label': 'Email' }),
  h('button', { class: 'btn primary' }, 'Sign in')) : null;
  put(root, h('div', { class: 'signin' },
    h('div', { class: 'signin-card' },
      h('div', { class: 'brand big' }, 'STOCKSHELF'),
      h('div', { class: 'brand-sub' }, 'Khwaish By Closet Hues'),
      h('p', null, 'Sign in with the Gmail the owner added for you.'),
      btn, dev, err)));
  if (!CFG.DEV_LOGIN) renderGoogleButton(btn);
}

window.addEventListener('ss-signin-needed', () => {
  toast('Your sign-in ran out. Sign in again; your scans are kept and will be sent.', 'error');
  showSignIn();
});

/* ------------------------------------------------------------------ start-up */

async function start() {
  if (!currentUser()) { showSignIn(); return; }
  const cached = cachedMe();
  catalog.loadSaved();
  if (cached) { S.me = cached; shell(); }
  else put(root, h('div', { class: 'loading' }, h('div', { class: 'brand big' }, 'STOCKSHELF'), h('p', null, 'Signing in…')));
  try {
    S.me = await me();
  } catch (e) {
    if (e instanceof SignInNeeded || !cached) {
      if (!(e instanceof SignInNeeded)) signOut();
      showSignIn(e.message);
      return;
    }
    toast(e.message, 'error'); // offline: carry on with what the phone has
  }
  if (!cached) shell(); else drawHeader();
  if (!catalog.data) {
    put(document.getElementById('view'), h('div', { class: 'loading' }, h('p', null, 'Loading products…')));
  }
  const drawnFromSaved = !!catalog.data && !!document.querySelector('#view > *:not(.loading)');
  try {
    await catalog.refresh();
    // Scan and the exhibition sale look codes up when they are scanned, so they need not be drawn again
    // (drawing them again would switch the camera off and on). Other screens are drawn with the fresh list.
    const screen = (location.hash.slice(1) || '').split('/')[0];
    if (!(drawnFromSaved && (screen === 'scan' || screen === 'sell'))) route();
  } catch (e) {
    if (e instanceof SignInNeeded) { showSignIn(e.message); return; }
    toast('Could not load the product list: ' + e.message, 'error');
  }
  queue.run();
  live.start(); // numbers changed on other phones show here within seconds
}

/* ------------------------------------------------------------------ the frame around every screen */

function tabsFor() {
  const t = [];
  if (S.me.actions.length) t.push(['scan', 'Scan', 'camera']);
  if (can('orders') || can('credit')) t.push(['orders', 'Orders', 'box']); // credit notes sit under Orders
  if (can('bills')) t.push(['bills', 'Bills', 'bill']); // shipping bills to print
  if (can('catalog')) t.push(['find', 'Find', 'search']);
  if (can('labels')) t.push(['stickers', 'Stickers', 'print']);
  if (can('reports')) t.push(['reports', 'Reports', 'chart']);
  if (canAdminTab()) t.push(['admin', 'Admin', 'gear']);
  return t;
}

function shell() {
  put(root, 
    h('header', { class: 'top', id: 'top' }),
    h('div', { id: 'unsaved', class: 'unsaved', role: 'status' }),
    h('nav', { class: 'tabbar', id: 'tabbar', 'aria-label': 'Screens' }),
    h('main', { id: 'view', class: 'view' }));
  drawHeader();
  route();
}

function drawHeader() {
  const top = document.getElementById('top');
  if (!top) return;
  const pending = queue.pending();
  put(top, 
    h('a', { class: 'brand', href: '#' }, 'STOCKSHELF'),
    h('div', { class: 'top-right' },
      pending ? h('span', { class: 'badge badge-wait', title: 'Changes waiting to reach the sheet' }, icon('clock'), ' ', pending, queue.offline ? ' · no signal' : '') : null,
      h('button', { class: 'btn ghost user-btn', onclick: userMenu },
        h('span', { class: 'user-name' }, S.me.name), h('span', { class: 'role-pill' }, S.me.role))));
  const bar = document.getElementById('tabbar');
  const cur = tabOf((location.hash.slice(1) || '').split('/')[0]);
  const tabs = tabsFor();
  bar.classList.toggle('many', tabs.length > 7);
  drawUnsaved();
  put(bar, tabs.map(([k, label, ic]) => h('a', { href: '#' + (k === 'orders' && !can('orders') ? 'credit' : k), class: 'tab' + (k === cur ? ' on' : ''), 'aria-current': k === cur ? 'page' : null },
    icon(ic), h('span', null, label))));
}

/**
 * A bar under the header on every screen while something is kept only on this phone: a stock count or a scan
 * list not saved yet, changes that could not be saved, or another person's changes waiting for them to sign in.
 * Until then nothing of it is in the sheet, so In hand does not show it on any phone.
 */
function drawUnsaved() {
  const el = document.getElementById('unsaved');
  if (!el || !S.me) return;
  const screen = (location.hash.slice(1) || '').split('/')[0] || 'scan';
  const onScan = screen === 'scan';
  const pcs = (n) => n + (n === 1 ? ' piece' : ' pieces');
  const notes = [];
  const list = recall('scanList:' + S.me.email, {}) || {};
  const listLines = Array.isArray(list.lines) ? list.lines : [];
  const count = recall('count', null);
  const countLines = count && count.lines ? Object.values(count.lines) : [];
  if (countLines.length && S.me.actions.includes('COUNT') && !(onScan && (recall('scan', {}) || {}).action === 'COUNT')) {
    const n = countLines.reduce((t, l) => t + (Number(l.n) || 0), 0);
    notes.push(h('div', { class: 'unsaved-note' },
      h('span', null, icon('warn'), ' ', h('b', null, 'Stock count at ' + count.location + ' not saved: '),
        pcs(n) + ', ' + countLines.length + (countLines.length === 1 ? ' size' : ' sizes') + '. In hand changes only after ',
        h('b', null, 'Save count'), listLines.length ? '. Save or clear your list first, then open the count.' : '.'),
      listLines.length ? null : h('a', { class: 'btn small', href: '#scan/count' }, 'Open count')));
  }
  if (listLines.length && !onScan) {
    const n = listLines.reduce((t, l) => t + (Number(l.qty) || 0), 0);
    notes.push(h('div', { class: 'unsaved-note' },
      h('span', null, icon('warn'), ' ', h('b', null, 'Your list is not saved: '), pcs(n) + '. Nothing reaches the sheet until you press ', h('b', null, 'Save'), '.'),
      h('a', { class: 'btn small', href: '#scan' }, 'Open list')));
  }
  const failed = queue.items.filter((i) => i.status === 'error' && i.email === S.me.email).length;
  if (failed && !onScan) {
    notes.push(h('div', { class: 'unsaved-note bad' },
      h('span', null, icon('warn'), ' ', h('b', null, failed + (failed === 1 ? ' change was' : ' changes were') + ' not saved. '), 'Open Scan, then Recent, to try again.'),
      h('a', { class: 'btn small', href: '#scan' }, 'Open')));
  }
  const others = queue.others();
  const otherN = Object.values(others).reduce((t, n) => t + n, 0);
  if (otherN && !onScan) {
    notes.push(h('div', { class: 'unsaved-note' },
      h('span', null, icon('warn'), ' ', h('b', null, otherN + (otherN === 1 ? ' change' : ' changes') + ' by ' + Object.keys(others).map((e) => String(e).split('@')[0]).join(', ')),
        ' waiting on this phone. They reach the sheet when that person signs in here again.')));
  }
  put(el, notes);
  el.hidden = !notes.length;
}
window.addEventListener('ss-remember', () => drawUnsaved());
window.addEventListener('storage', () => drawUnsaved());

async function userMenu() {
  const u = currentUser();
  const choice = await dialog(S.me.name, h('div', null,
    h('p', null, S.me.email, ' · ', S.me.role),
    h('p', { class: 'small muted' }, 'Product list from ', catalog.at || '—', '. It refreshes when you open STOCKSHELF.'),
    queue.pending() ? h('p', { class: 'small error' }, queue.pending() + ' of your changes are still waiting to be sent from this phone. ' +
      'If you sign out now, they wait here until you sign in on this phone again.') : null,
    h('p', { class: 'small muted' }, 'On a shared phone, always sign out when you finish.')),
  [{ label: 'Refresh product list', value: 'refresh' }, { label: 'Sign out', value: 'out', kind: 'danger' }, { label: 'Close', value: null }]);
  if (choice === 'refresh') {
    try { await catalog.refresh(); toast('Product list refreshed.', 'ok'); route(); } catch (e) { toast(e.message, 'error'); }
  } else if (choice === 'out') {
    if (queue.pending()) {
      const sure = await dialog('Sign out with changes not sent?', h('p', null, queue.pending() + ' of your changes have not reached the sheet yet. ' +
        'They stay on this phone and are sent the next time you sign in here. Wait for a signal first if you can.'),
      [{ label: 'Wait', value: false, kind: 'primary' }, { label: 'Sign out anyway', value: true, kind: 'danger' }]);
      if (!sure) return u;
    }
    dropBills();
    signOut();
    showSignIn();
  }
  return u;
}

/* ------------------------------------------------------------------ screens */

/** The tab a screen sits under: credit notes are part of Orders, the exhibition sale part of Scan. */
function tabOf(screen) {
  return screen === 'credit' ? 'orders' : screen === 'sell' ? 'scan' : screen;
}

function route() {
  const view = document.getElementById('view');
  if (!view || !S.me) return;
  if (cleanup) { cleanup(); cleanup = null; }
  const tabs = tabsFor().map((t) => t[0]);
  let [screen, arg] = (location.hash.slice(1) || '').split('/');
  if (screen === 'credit' && !can('credit')) screen = '';
  if (screen === 'sell' && !can('sell')) screen = '';
  if (!tabs.includes(tabOf(screen))) { screen = tabs[0]; arg = undefined; }
  if (screen === 'orders' && !can('orders')) screen = 'credit';
  if ((location.hash.slice(1) || '').split('/')[0] !== screen) history.replaceState(null, '', '#' + screen + (arg ? '/' + arg : ''));
  drawHeader();
  if (!catalog.data) {
    put(view, h('div', { class: 'loading' }, h('p', null, 'Loading products…')));
    return;
  }
  view.className = 'view view-' + screen;
  if (screen === 'scan') cleanup = renderScan(view, arg === 'count' ? { action: 'COUNT' } : {});
  else if (screen === 'find') cleanup = renderFind(view, arg);
  else if (screen === 'orders') cleanup = renderOrders(view, arg);
  else if (screen === 'credit') cleanup = renderCredit(view, arg);
  else if (screen === 'bills') cleanup = renderBills(view);
  else if (screen === 'sell') cleanup = renderSell(view);
  else if (screen === 'stickers') cleanup = renderLabels(view);
  else if (screen === 'reports') cleanup = renderReports(view, arg);
  else if (screen === 'admin') cleanup = renderAdmin(view);
}

window.addEventListener('hashchange', route);
queue.listeners.add(() => drawHeader());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopCamera();
});
listenForWedge((code, how) => { if (S.codeHandler) S.codeHandler(code, how); });
// A product photo that cannot load (no signal, photo removed) leaves a plain space, not a broken-image sign.
document.addEventListener('error', (e) => { if (e.target && e.target.tagName === 'IMG') e.target.classList.add('img-failed'); }, true);

// Opens without a signal: the screens are kept on the phone by sw.js.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

start();

export { go, call };
