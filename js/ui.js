// Small helpers for building screens. Text always goes in as text, never as HTML.

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

/** Adds children to an element, skipping empty ones and opening lists (the DOM's own append() would print them as text). */
export function add(el, ...children) {
  append(el, children);
  return el;
}

/** Replaces an element's contents. */
export function put(el, ...children) {
  return add(clear(el), ...children);
}

const SVG = 'http://www.w3.org/2000/svg';
const ICONS = {
  scan: 'M3 5v14M6 5v14M9 5v14M13 5v14M16 5v14M18 5v14M21 5v14',
  typed: 'M3 7h18v10H3zM6 10h1M9 10h1M12 10h1M15 10h1M18 10h0M7 14h10',
  manual: 'M4 20l4-1 10-10-3-3L5 16l-1 4zM13 6l3 3',
  imported: 'M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9a4.5 4.5 0 0 0 1 9z',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L21 21',
  tag: 'M3 12V4h8l10 10-8 8L3 12zM7.5 8.5h.01',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-1-3-2 .3-1.4-1.4.3-2-3-1-1 2h-2l-1-2-3 1 .3 2L6 7.3 4 7 3 10l2 1v2l-2 1 1 3 2-.3 1.4 1.4-.3 2 3 1 1-2h2l1 2 3-1-.3-2 1.4-1.4 2 .3 1-3-2-1z',
  flash: 'M13 2L4 14h7l-1 8 9-12h-7l1-8z',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M4 12l5 5L20 6',
  warn: 'M12 3l10 18H2L12 3zM12 10v5M12 18h.01',
  sync: 'M20 11a8 8 0 0 0-14.7-4M4 4v4h4M4 13a8 8 0 0 0 14.7 4M20 20v-4h-4',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  print: 'M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z',
  back: 'M15 5l-7 7 7 7',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  box: 'M3 7l9-4 9 4v10l-9 4-9-4V7zM3 7l9 4 9-4M12 11v10',
  truck: 'M2 6h11v10H2zM13 10h4l4 4v2h-8M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z',
  bill: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3zM9 8h6M9 12h6M9 16h3',
};

export function icon(name, cls) {
  const el = document.createElementNS(SVG, 'svg');
  el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('class', 'icon' + (cls ? ' ' + cls : ''));
  el.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', ICONS[name] || '');
  el.appendChild(p);
  return el;
}

/** How a size's count is known: the small symbols shown next to stock numbers. */
export const PROOF = {
  scan: { label: 'Scanned', hint: 'Last change was a barcode scan: proof the piece is here.' },
  typed: { label: 'Typed code', hint: 'Code was typed in by hand, not scanned.' },
  manual: { label: 'Hand change', hint: 'Number was set by hand, without scanning.' },
  imported: { label: 'Not scanned', hint: 'Only the number Shopify had at the start: nobody has scanned this size yet. Not counted in hand.' },
};

export function proofMark(proof, withLabel) {
  const p = PROOF[proof];
  if (!p) return null;
  return h('span', { class: 'proof proof-' + proof, title: p.hint }, icon(proof), withLabel ? p.label : null);
}

export function money(n) {
  if (n === null || n === undefined || n === '') return '';
  return '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export function designNo(n) {
  return '#' + String(n).padStart(4, '0');
}

let toastTimer;
export function toast(text, kind) {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.className = 'show ' + (kind || '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, kind === 'error' ? 6000 : 3500);
}

let audio;
/** A short beep: high for a good scan, low and double for a problem. Also a buzz on phones. */
export function beep(ok) {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const tones = ok ? [[1320, 0, 0.09]] : [[330, 0, 0.14], [330, 0.2, 0.14]];
    for (const [freq, at, len] of tones) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = freq;
      o.type = 'square';
      g.gain.value = 0.06;
      o.connect(g).connect(audio.destination);
      o.start(audio.currentTime + at);
      o.stop(audio.currentTime + at + len);
    }
  } catch (e) { /* sound is optional */ }
  if (navigator.vibrate) navigator.vibrate(ok ? 60 : [80, 60, 80]);
}

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2);
}

/** Opens a dialog with a title, content and buttons. Resolves with the pressed button's value. */
export function dialog(title, content, buttons) {
  return new Promise((resolve) => {
    const close = (v) => { wrap.remove(); resolve(v); };
    const wrap = h('div', { class: 'modal-wrap', onclick: (e) => { if (e.target === wrap) close(null); } },
      h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('h2', null, title),
        h('div', { class: 'modal-body' }, content),
        h('div', { class: 'modal-actions' }, (buttons || [{ label: 'Close', value: null }]).map((b) =>
          h('button', { class: 'btn ' + (b.kind || ''), onclick: () => close(typeof b.value === 'function' ? b.value() : b.value) }, b.label)))));
    document.body.appendChild(wrap);
    const first = wrap.querySelector('input, select, textarea, .btn.primary');
    if (first) first.focus();
  });
}

/** A photo address at a size: Shopify's pictures can be asked for smaller; other links and gallery photos stay as they are. */
export function shopifyImg(url, width) {
  if (!url) return '';
  if (!/^https:\/\/(cdn\.shopify\.com\/|[^/?#]+\/cdn\/shop\/)/.test(url)) return url;
  return url + (url.includes('?') ? '&' : '?') + 'width=' + width;
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function csv(rows) {
  return rows.map((r) => r.map((v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',')).join('\n');
}

export function download(name, text, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: type || 'text/csv' })), download: name });
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
