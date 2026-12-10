// Talking to the STOCKSHELF backend (Apps Script on the master sheet): Google sign-in, calls,
// the product list kept on the phone, and the queue that sends scans in order, even on a weak signal.
import { uuid } from './ui.js';

const CFG = window.STOCKSHELF || {};
const KEYS = { token: 'ss_token', catalog: 'ss_catalog', queue: 'ss_queue', me: 'ss_me' };

export class SignInNeeded extends Error {}

/* ------------------------------------------------------------------ sign-in */

let token = load(KEYS.token);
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
}

export function currentUser() {
  return token;
}

export function signOut() {
  token = null;
  save(KEYS.token, null);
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

export async function call(action, params) {
  if (!CFG.API_URL || CFG.API_URL.includes('PASTE')) throw new Error('STOCKSHELF is not connected yet: the API address is missing in config.js.');
  const idToken = await getToken();
  let res;
  try {
    res = await fetch(CFG.API_URL, {
      method: 'POST',
      // Plain text keeps the browser from asking Google's server for permission first (Apps Script cannot answer that).
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ idToken, action, params: params || {} }),
      redirect: 'follow',
    });
  } catch (e) {
    const err = new Error('No connection. Check the internet and try again.');
    err.offline = true;
    throw err;
  }
  if (!res.ok) {
    const err = new Error('The STOCKSHELF server did not answer (' + res.status + ').');
    err.offline = res.status >= 500;
    throw err;
  }
  let body;
  try { body = await res.json(); } catch (e) { throw new Error('The STOCKSHELF server sent something unexpected. Is the address in config.js right?'); }
  if (!body.ok) {
    if (/sign-in has expired|Please sign in|not for STOCKSHELF/.test(body.error)) {
      token = null;
      save(KEYS.token, null);
      throw new SignInNeeded(body.error);
    }
    throw new Error(body.error);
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

export const catalog = {
  data: null,
  byCode: new Map(),
  sizes: [],
  designs: new Map(),
  at: '',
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
    const cols = data.cols;
    this.designs = new Map();
    for (const [pid, d] of Object.entries(data.designs)) {
      this.designs.set(pid, {
        productId: pid, no: d[0], title: d[1], type: d[2], image: d[3] ? data.imgPrefix + d[3] : '',
        url: d[4] ? data.urlPrefix + d[4] : '', sizes: [],
      });
    }
    this.byCode = new Map();
    this.sizes = data.rows.map((row) => {
      const s = {};
      cols.forEach((c, i) => { s[c] = row[i]; });
      const d = this.designs.get(s.productId);
      s.design = d;
      s.image = s.image ? data.imgPrefix + s.image : (d ? d.image : '');
      if (d) d.sizes.push(s);
      this.byCode.set(String(s.code).toUpperCase(), s);
      return s;
    });
    if (store && token) save(KEYS.catalog, { email: token.email, data });
    this.listeners.forEach((f) => f());
  },

  find(code) {
    return this.byCode.get(String(code || '').trim().toUpperCase()) || null;
  },

  /** Puts the numbers a stock change sent back onto the saved list. */
  update(res) {
    const s = this.find(res.code);
    if (!s) return;
    for (const k of ['cp', 'kol', 'total', 'placeholder', 'proof']) {
      if (res[k] !== undefined && (res[k] !== null || s[k] === null)) s[k] = res[k];
    }
    const i = this.data.cols.indexOf('code');
    const row = this.data.rows.find((r) => r[i] === s.code);
    if (row) this.data.cols.forEach((c, j) => { if (['cp', 'kol', 'total', 'placeholder', 'proof'].includes(c)) row[j] = s[c]; });
    if (token) save(KEYS.catalog, { email: token.email, data: this.data });
    this.listeners.forEach((f) => f());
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
// sent one at a time in the order they were scanned, each with its own id so a resend is never counted twice.
export const queue = {
  items: load(KEYS.queue) || [],
  listeners: new Set(),
  running: false,
  offline: false,

  add(params, label) {
    const item = {
      id: uuid(), email: token && token.email, params: { ...params }, label, status: 'waiting', at: Date.now(),
      result: null, error: '',
    };
    item.params.clientId = item.id;
    this.items.unshift(item);
    this.trim();
    this.changed();
    this.run();
    return item;
  },

  trim() {
    // Keep everything not yet sent, plus the latest 40 finished ones.
    let done = 0;
    this.items = this.items.filter((i) => i.status === 'waiting' || i.status === 'sending' || ++done <= 40);
  },

  pending() {
    return this.items.filter((i) => i.status === 'waiting' || i.status === 'sending').length;
  },

  changed() {
    save(KEYS.queue, this.items);
    this.listeners.forEach((f) => f());
  },

  async run() {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const me = token && token.email;
        const next = [...this.items].reverse().find((i) => (i.status === 'waiting' || i.status === 'sending') && i.email === me);
        if (!next) break;
        next.status = 'sending';
        this.changed();
        try {
          const res = await call('move', next.params);
          next.status = 'done';
          next.result = res;
          this.offline = false;
          catalog.update(res);
          this.listeners.forEach((f) => f(next));
        } catch (e) {
          if (e.offline || e instanceof SignInNeeded) {
            next.status = 'waiting';
            this.offline = !!e.offline;
            this.changed();
            if (e instanceof SignInNeeded) window.dispatchEvent(new CustomEvent('ss-signin-needed'));
            else setTimeout(() => this.run(), 8000);
            break;
          }
          next.status = 'error';
          next.error = e.message;
          this.listeners.forEach((f) => f(next));
        }
        this.changed();
      }
    } finally {
      this.running = false;
    }
  },

  dismiss(id) {
    this.items = this.items.filter((i) => i.id !== id);
    this.changed();
  },
};

window.addEventListener('online', () => queue.run());
