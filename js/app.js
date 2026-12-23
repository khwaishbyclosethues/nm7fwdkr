// STOCKSHELF: start-up, sign-in, the tab bar and moving between screens.
import { h, put, add, clear, icon, toast, dialog } from './ui.js';
import { call, me, cachedMe, catalog, queue, live, currentUser, setCredential, signOut, renderGoogleButton, SignInNeeded, onSignIn } from './api.js';
import { S, can, go } from './state.js';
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
  put(bar, tabs.map(([k, label, ic]) => h('a', { href: '#' + (k === 'orders' && !can('orders') ? 'credit' : k), class: 'tab' + (k === cur ? ' on' : ''), 'aria-current': k === cur ? 'page' : null },
    icon(ic), h('span', null, label))));
}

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
  if (screen === 'scan') cleanup = renderScan(view);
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
