// Talking to the STOCKSHELF backend (Apps Script on the master sheet): Google sign-in, calls,
// the product list kept on the phone, and the queue that sends scans in order, even on a weak signal.
import { uuid } from './ui.js';

const CFG = window.STOCKSHELF || {};
const KEYS = { token: 'ss_token', catalog: 'ss_catalog', queue: 'ss_queue', me: 'ss_me', session: 'ss_session' };
const SESSION_MS = 12 * 3600e3 - 10 * 60e3; // STOCKSHELF sessions last 12 hours; renew a little before.

export class SignInNeeded extends Error {}

/* ------------------------------------------------------------------ sign-in */

let token = load(KEYS.token);
let session = load(KEYS.session); // {s, email, exp}: a 12-hour STOCKSHELF session, so Google is asked once a day, not every hour
let signInWaiters = [];

function load(k) {
  try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; }
}
function save(k, v) {
  try {
    if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v));
  } catch (e) { /* storage full: keep going */ }
}

function decodeJwt(jwt) {
  const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(decodeURIComponent(escape(atob(part))));
}

/** Called with the Google sign-in result. */
export function setCredential(jwt) {
  const info = jwt.startsWith('tok:')
    ? { email: jwt.slice(4), exp: Math.floor(Date.now() / 1000) + 3600, name: jwt.slice(4) }
    : decodeJwt(jwt);
  token = { jwt, exp: info.exp, email: String(info.email).toLowerCase(), name: info.name || info.email, picture: info.picture || '' };
  save(KEYS.token, token);
  const w = signInWaiters;
  signInWaiters = [];
  w.forEach((f) => f(token));
  signInListeners.forEach((f) => f(token));
}

const signInListeners = new Set();
/** Runs fn each time Google hands back a sign-in (from the button, or a quiet renewal). */
export function onSignIn(fn) {
  signInListeners.add(fn);
}

export function currentUser() {
  return token;
}

export function signOut() {
  token = null;
  session = null;
  save(KEYS.token, null);
  save(KEYS.session, null);
  save(KEYS.me, null);
  if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
}

let gisReady = null;
/** Loads Google's sign-in script once and sets it up. */
export function initGoogle() {
  if (CFG.DEV_LOGIN) return Promise.resolve(false);
  if (gisReady) return gisReady;
  gisReady = new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => {
      google.accounts.id.initialize({
        client_id: CFG.GOOGLE_CLIENT_ID,
        callback: (r) => setCredential(r.credential),
        auto_select: true,
        cancel_on_tap_outside: false,
        use_fedcm_for_prompt: true,
        itp_support: true,
      });
      resolve(true);
    };
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  return gisReady;
}

export function renderGoogleButton(el) {
  initGoogle().then((ok) => {
    if (!ok) return;
    google.accounts.id.renderButton(el, { theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill', width: 280 });
    google.accounts.id.prompt();
  });
}

function tokenFresh() {
  return token && token.exp * 1000 > Date.now() + 90 * 1000;
}

function sessionFresh() {
  return session && token && session.email === token.email && session.exp > Date.now() + 60e3;
}

/** True when this phone can make calls without asking Google (a session or a fresh token). */
export function signedInNow() {
  return !!(sessionFresh() || tokenFresh());
}

/** A valid sign-in token. Tries a silent renewal first; if that fails the sign-in screen is needed. */
async function getToken() {
  if (tokenFresh()) return token.jwt;
  if (CFG.DEV_LOGIN && token) { setCredential('tok:' + token.email); return token.jwt; }
  if (await initGoogle()) {
    const renewed = new Promise((resolve) => {
      signInWaiters.push(resolve);
      setTimeout(() => resolve(null), 8000);
    });
    google.accounts.id.prompt();
    const t = await renewed;
    if (t && tokenFresh()) return t.jwt;
  }
  throw new SignInNeeded('Please sign in again.');
}

/* ------------------------------------------------------------------ calls */

/**
 * One call to the STOCKSHELF server. opts.timeout (ms): give up after that long (the live check uses it, so a call
 * stuck on a weak signal does not stop the numbers updating).
 */
export async function call(action, params, opts) {
  opts = opts || {};
  if (!CFG.API_URL || CFG.API_URL.includes('PASTE')) throw new Error('STOCKSHELF is not connected yet: the API address is missing in config.js.');
  const usedSession = sessionFresh();
  const auth = usedSession ? { session: session.s } : { idToken: await getToken() };
  let res;
  const stop = opts.timeout && typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = stop ? setTimeout(() => stop.abort(), opts.timeout) : null;
  try {
    res = await fetch(CFG.API_URL, {
      method: 'POST',
      // Plain text keeps the browser from asking Google's server for permission first (Apps Script cannot answer that).
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...auth, action, params: params || {} }),
      redirect: 'follow',
      signal: stop ? stop.signal : undefined,
    });
  } catch (e) {
    const err = new Error('No connection. Check the internet and try again.');
    err.offline = true;
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!res.ok) {
    const err = new Error('The STOCKSHELF server did not answer (' + res.status + ').');
    err.offline = res.status >= 500;
    throw err;
  }
  let body;
  try { body = await res.json(); } catch (e) { throw new Error('The STOCKSHELF server sent something unexpected. Is the address in config.js right?'); }
  if (body.session && token) {
    session = { s: body.session, email: token.email, exp: Date.now() + SESSION_MS };
    save(KEYS.session, session);
  }
  if (!body.ok) {
    if (/sign-in has expired|Please sign in|not for STOCKSHELF/.test(body.error)) {
      session = null;
      save(KEYS.session, null);
      // A session an Admin ended (or an old one): try once more with the Google sign-in.
      if (usedSession && !opts.retried) return call(action, params, { ...opts, retried: true });
      token = null;
      save(KEYS.token, null);
      throw new SignInNeeded(body.error);
    }
    const err = new Error(body.error);
    err.retry = !!body.retry;
    throw err;
  }
  return body.data;
}

export function cachedMe() {
  const m = load(KEYS.me);
  return m && token && m.email === token.email ? m : null;
}

export async function me() {
  const m = await call('me');
  save(KEYS.me, m);
  return m;
}

/* ------------------------------------------------------------------ the product list */

/** "KH-" for KH-0477-M: the part of a code before the design number. */
export function codePrefix(code) {
  const m = String(code).match(/^([A-Z]+-)\d/);
  return m ? m[1] : '';
}

/** What a label barcode holds: the code without its "KH-" (0477-M), so the bars can be wide enough to read easily. */
export function barcodeText(code) {
  return String(code).slice(codePrefix(code).length);
}

const STOCK_KEYS = ['cp', 'kol', 'total', 'placeholder', 'proof', 'damaged', 'ns', 'lastUpdated'];

export const catalog = {
  data: null,
  byCode: new Map(),
  sizes: [],
  designs: new Map(),
  at: '',
  v: 0, // the number of the latest change this list has (see live below)
  listeners: new Set(),

  loadSaved() {
    const saved = load(KEYS.catalog);
    if (saved && token && saved.email === token.email) this.set(saved.data, false);
    return !!this.data;
  },

  async refresh() {
    const data = await call('catalog');
    this.set(data, true);
    return data;
  },

  set(data, store) {
    this.data = data;
    this.at = data.at;
    this.v = Number(data.v) || 0;
    const cols = data.cols;
    // A photo kept in full (not on the usual Shopify path) is used as it is.
    const photo = (x) => (!x ? '' : /^(https?:\/\/|data:image\/)/.test(x) ? x : data.imgPrefix + x);
    this.designs = new Map();
    for (const [pid, d] of Object.entries(data.designs)) {
      this.designs.set(pid, {
        productId: pid, no: d[0], title: d[1], type: d[2], image: photo(d[3]),
        url: d[4] ? data.urlPrefix + d[4] : '', hand: d[5] === 1, sizes: [],
      });
    }
    this.byCode = new Map();
    this.sizes = data.rows.map((row) => {
      const s = {};
      cols.forEach((c, i) => { s[c] = row[i]; });
      const d = this.designs.get(s.productId);
      s.design = d;
      s.image = s.image ? photo(s.image) : (d ? d.image : '');
      if (s.ns === undefined) s.ns = 0; // a list from before "not scanned" was counted apart
      if (d) d.sizes.push(s);
      this.byCode.set(String(s.code).toUpperCase(), s);
      return s;
    });
    if (store && token) save(KEYS.catalog, { email: token.email, data });
    this.listeners.forEach((f) => f());
  },

  /** The size with this code. Label barcodes leave out the "KH-" at the front: 0477-M finds KH-0477-M. */
  find(code) {
    const c = String(code || '').trim().toUpperCase();
    return this.byCode.get(c) || (/^\d{4,}[A-Z]?-/.test(c) && this.sizes.length ? this.byCode.get(codePrefix(this.sizes[0].code) + c) : null) || null;
  },

  /** The full code (KH-0477-M) for a scanned or typed code, or the text as typed when no size has it. */
  codeOf(code) {
    const s = this.find(code);
    return s ? s.code : String(code || '').trim().toUpperCase();
  },

  /** Puts the numbers a stock change sent back onto the saved list. */
  update(res, quiet) {
    const s = this.find(res.code);
    if (!s) return;
    for (const k of STOCK_KEYS) {
      if (res[k] !== undefined && (res[k] !== null || s[k] === null)) s[k] = res[k];
    }
    const i = this.data.cols.indexOf('code');
    const row = this.data.rows.find((r) => r[i] === s.code);
    if (row) this.data.cols.forEach((c, j) => { if (STOCK_KEYS.includes(c)) row[j] = s[c]; });
    if (quiet) return;
    if (token) save(KEYS.catalog, { email: token.email, data: this.data });
    this.listeners.forEach((f) => f());
  },

  /** The numbers of the sizes another phone changed (from live.check). */
  apply(res) {
    const codes = Object.keys(res.codes || {});
    codes.forEach((code) => {
      const vals = res.codes[code];
      const one = { code };
      res.cols.forEach((c, k) => { one[c] = vals[k]; });
      this.update(one, true);
    });
    this.v = Number(res.v) || this.v;
    this.data.v = this.v;
    if (token) save(KEYS.catalog, { email: token.email, data: this.data });
    if (codes.length) this.listeners.forEach((f) => f());
  },

  /** Designs matching a search: design number, code, name or colour. */
  search(q, limit) {
    q = String(q || '').trim().toLowerCase();
    const all = [...this.designs.values()];
    if (!q) return all.sort((a, b) => b.no - a.no).slice(0, limit || 60);
    const num = q.replace(/^#|^kh-?/i, '').replace(/^0+/, '');
    const out = [];
    for (const d of all) {
      let score = 0;
      if (num && String(d.no) === num.split('-')[0].replace(/[a-z]$/i, '')) score = 100;
      else if (d.title.toLowerCase().includes(q)) score = 50;
      else if (d.sizes.some((s) => s.code.toLowerCase().startsWith(q))) score = 80;
      else if (d.sizes.some((s) => String(s.colour).toLowerCase().includes(q))) score = 20;
      else if (q.split(/\s+/).every((w) => (d.title + ' ' + d.sizes.map((s) => s.colour).join(' ')).toLowerCase().includes(w))) score = 10;
      if (score) out.push([score, d]);
    }
    return out.sort((a, b) => b[0] - a[0] || b[1].no - a[1].no).slice(0, limit || 60).map((x) => x[1]);
  },
};

/* ------------------------------------------------------------------ the send queue */

// Every stock change goes through here. Changes are kept on the phone until the sheet confirms them,
// sent in the order they were scanned (several at a time when many are waiting), each with its own id
// so a resend is never counted twice. A change that failed only because STOCKSHELF was busy or the
// network was bad is tried again by itself.
export const queue = {
  items: load(KEYS.queue) || [],
  listeners: new Set(),
  running: false,
  offline: false,
  wait: 0, // how long to wait before trying a busy server again
  timer: null,

  add(params, label) {
    const item = {
      id: uuid(), email: token && token.email, params: { ...params }, label, status: 'waiting', at: Date.now(),
      result: null, error: '', tries: 0,
    };
    item.params.clientId = item.id;
    this.items.unshift(item);
    this.trim();
    this.changed();
    // Sent a moment later, so the pieces of a list saved together go to the sheet in one call.
    clearTimeout(this.kick);
    this.kick = setTimeout(() => this.run(), 0);
    return item;
  },

  trim() {
    // Keep everything not yet sent or not seen, plus the latest 40 finished ones.
    let done = 0;
    this.items = this.items.filter((i) => i.status === 'waiting' || i.status === 'sending' || i.status === 'error' || ++done <= 40);
  },

  /** Changes of the person signed in that have not reached the sheet. */
  pending(email) {
    const me = email || (token && token.email);
    return this.items.filter((i) => (i.status === 'waiting' || i.status === 'sending') && i.email === me).length;
  },

  /** Changes made on this phone by other people, waiting for them to sign in again. */
  others() {
    const me = token && token.email;
    const by = {};
    this.items.forEach((i) => { if ((i.status === 'waiting' || i.status === 'sending') && i.email !== me) by[i.email] = (by[i.email] || 0) + 1; });
    return by;
  },

  changed() {
    save(KEYS.queue, this.items);
    this.listeners.forEach((f) => f());
  },

  later(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), ms);
  },

  finish(item, res) {
    item.status = 'done';
    item.result = res;
    item.error = '';
    catalog.update(res);
    this.listeners.forEach((f) => f(item));
    live.soon(); // reports on this phone show the change straight away too
  },

  fail(item, e) {
    item.tries = (item.tries || 0) + 1;
    if (e.retry && item.tries < 12) {
      item.status = 'waiting';
      item.error = e.message;
      return true;
    }
    item.status = 'error';
    item.error = e.message;
    this.listeners.forEach((f) => f(item));
    return false;
  },

  async run() {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const me = token && token.email;
        const waiting = [...this.items].reverse().filter((i) => (i.status === 'waiting' || i.status === 'sending') && i.email === me);
        if (!waiting.length) break;
        const batch = waiting.slice(0, waiting.length > 1 ? 20 : 1);
        batch.forEach((i) => { i.status = 'sending'; });
        this.changed();
        let busy = false;
        try {
          if (batch.length === 1) {
            try {
              this.finish(batch[0], await call('move', batch[0].params));
            } catch (e) {
              if (e.offline || e instanceof SignInNeeded) throw e;
              busy = this.fail(batch[0], e);
            }
          } else {
            const out = await call('moveMany', { items: batch.map((i) => i.params) });
            out.forEach((r, k) => {
              if (r.ok) this.finish(batch[k], r.data);
              else if (this.fail(batch[k], Object.assign(new Error(r.error), { retry: r.retry }))) busy = true;
            });
          }
          this.offline = false;
        } catch (e) {
          batch.forEach((i) => { if (i.status === 'sending') i.status = 'waiting'; });
          if (e.offline || e instanceof SignInNeeded) {
            this.offline = !!e.offline;
            this.changed();
            if (e instanceof SignInNeeded) window.dispatchEvent(new CustomEvent('ss-signin-needed'));
            else this.later(8000);
            break;
          }
          // The whole batch was refused (for example STOCKSHELF was busy): each item counts one try.
          batch.forEach((i) => { busy = this.fail(i, e) || busy; });
        }
        this.changed();
        if (busy) {
          this.wait = Math.min(60000, (this.wait || 2500) * 2);
          this.later(this.wait);
          break;
        }
        this.wait = 0;
      }
    } finally {
      this.running = false;
    }
  },

  /** Sends a change that failed once more (after the person fixed the cause). */
  retry(id) {
    const it = this.items.find((i) => i.id === id);
    if (!it) return;
    it.status = 'waiting';
    it.error = '';
    it.tries = 0;
    this.changed();
    this.run();
  },

  dismiss(id) {
    this.items = this.items.filter((i) => i.id !== id);
    this.changed();
  },

  /** After an undo: the change is shown as taken back. */
  undone(id) {
    const it = this.items.find((i) => i.id === id);
    if (it) { it.undone = true; this.changed(); }
  },
};

window.addEventListener('online', () => queue.run());

/* ------------------------------------------------------------------ live numbers on every phone */

// While STOCKSHELF is open, the phone asks every LIVE_MS whether anything changed in the sheet (a cheap call), and
// gets the stock numbers of the sizes another phone changed. Screens that show numbers redraw, and open reports
// load again (the 'ss-changed' event). Nothing is asked while the phone is locked or STOCKSHELF is in the background.
// Every 3 seconds: a scan saved on one phone shows on the others about 5 seconds after it was made (Google takes
// 1 to 3 seconds to save it, then up to 3 seconds until the next question, then about a second for the answer).
const LIVE_MS = 3000;
const LIVE_TIMEOUT = 10000;

export const live = {
  timer: null,
  busy: false,
  on: false,

  start() {
    this.on = true;
    this.later(LIVE_MS);
  },

  stop() {
    this.on = false;
    clearTimeout(this.timer);
  },

  later(ms) {
    clearTimeout(this.timer);
    if (this.on) this.timer = setTimeout(() => this.check(), ms);
  },

  /** Soon after this phone's own change reached the sheet. */
  soon() {
    this.later(400);
  },

  async check() {
    if (!this.on) return;
    if (document.hidden || !catalog.data || !signedInNow()) { this.later(LIVE_MS); return; }
    if (this.busy) return;
    this.busy = true;
    try {
      const res = await call('pulse', { since: catalog.v }, { timeout: LIVE_TIMEOUT });
      if (res.full) {
        await catalog.refresh();
        window.dispatchEvent(new CustomEvent('ss-changed'));
      } else if (res.changed) {
        catalog.apply(res);
        window.dispatchEvent(new CustomEvent('ss-changed'));
      } else if (res.v) {
        catalog.v = Math.max(catalog.v, Number(res.v) || 0);
      }
    } catch (e) {
      if (e instanceof SignInNeeded) { this.busy = false; this.stop(); return; }
      // No signal or STOCKSHELF busy: ask again next time.
    }
    this.busy = false;
    this.later(LIVE_MS);
  },
};

document.addEventListener('visibilitychange', () => { if (!document.hidden && live.on) live.later(300); });
