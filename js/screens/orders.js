// Orders: website orders to pack. Each order's pieces came off CP Tank the moment it arrived. Packers
// scan every piece into the parcel and then the India Post barcode; when all pieces are packed and the
// number is known, STOCKSHELF marks the order shipped on the website and the customer gets an email.
import { h, put, icon, toast, dialog, beep, shopifyImg, uuid } from '../ui.js';
import { call, catalog } from '../api.js';
import { S, can, go, recall, remember } from '../state.js';
import { CameraScanner, KeyTiming } from '../scanner.js';
import { seg } from './scan.js';
import { ordersSwitch } from './credit.js';

const IP_NUMBER = /^[A-Z]{2}\d{9}[A-Z]{2}$/;
const STATE_CLASS = {
  'To pack': 'badge-pack', 'Packed, waiting for tracking': 'badge-wait', Packed: 'badge-ready', 'Not marked shipped': 'badge-bad',
  Shipped: 'badge-done', Cancelled: 'badge-off',
};

let cam = null;
function stopCam() { if (cam) cam.stop(); }
let lastData = null; // the list from the last visit, shown at once while a fresh one loads

export function renderOrders(view, openId) {
  const st = { data: lastData, filter: recall('ordersFilter', 'pack'), busy: false };
  const head = h('section', { class: 'card' });
  const body = h('div');
  put(view, openId ? null : ordersSwitch('orders'), head, body);

  async function load(sync) {
    if (sync) {
      try { await call('ordersSync', {}); } catch (e) { toast(e.message, 'error'); }
    }
    const before = openId && st.data ? JSON.stringify(find(openId) || null) : null;
    try {
      st.data = lastData = await call('orders', {});
    } catch (e) {
      if (st.data) { toast(e.message, 'error'); return; }
      put(body, h('div', { class: 'card' }, h('p', { class: 'error' }, e.message), h('button', { class: 'btn', onclick: () => load() }, 'Try again')));
      return;
    }
    if (st.busy) return;
    // An order being packed is drawn again only if it changed (so the camera keeps running).
    if (before && JSON.stringify(find(openId) || null) === before) { drawHead(); return; }
    draw();
  }

  function find(id) { return st.data && st.data.orders.find((o) => o.id === String(id)); }
  function replace(o) {
    const i = st.data.orders.findIndex((x) => x.id === o.id);
    if (i >= 0) st.data.orders[i] = o; else st.data.orders.push(o);
  }

  function draw() {
    stopCam();
    S.codeHandler = null;
    if (!st.data) return;
    const o = openId ? find(openId) : null;
    if (openId && !o) { go('orders'); return; }
    drawHead();
    if (o) drawOrder(o); else drawList();
  }

  function drawHead() {
    const d = st.data;
    const synced = d.synced ? new Date(d.synced).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'not yet';
    const btn = h('button', { class: 'btn small', onclick: async () => { btn.disabled = true; await load(true); } }, icon('sync'), 'Check for new orders');
    put(head,
      h('div', { class: 'row between wrap' }, h('h2', null, 'Website orders'), btn),
      h('p', { class: 'help' }, 'Each order\'s pieces come off CP Tank as soon as it is placed. Scan every piece into the parcel, then the India Post barcode. ',
        'When everything is packed and the number is known, the order is marked shipped on the website and the customer gets an email.'),
      h('p', { class: 'small muted' }, 'Orders from ', d.from || '—', ' · last checked ', synced, ' (every 5 minutes by itself)'),
      d.connected ? null : h('p', { class: 'small error' }, icon('warn'), ' The website is not connected, so no orders come in. An Admin connects it in Admin → Website.'),
      d.barcode ? null : h('p', { class: 'small warnc' }, icon('warn'), ' The Barcode sheet is not linked (Admin → Online orders), so India Post numbers must be scanned or typed here.'));
  }

  /* ---------------------------------------------------------------- the list */

  function groups() {
    const all = st.data.orders;
    return {
      pack: all.filter((o) => o.state === 'To pack'),
      wait: all.filter((o) => ['Packed, waiting for tracking', 'Packed', 'Not marked shipped'].includes(o.state)),
      done: all.filter((o) => o.state === 'Shipped' || o.state === 'Cancelled'),
    };
  }

  function drawList() {
    const g = groups();
    const names = { pack: 'To pack', wait: 'Packed, not shipped', done: 'Shipped / cancelled (3 days)' };
    const list = g[st.filter] || g.pack;
    put(body,
      h('div', { class: 'chips' }, Object.keys(names).map((k) => h('button', {
        class: 'chip' + (st.filter === k ? ' on' : ''), onclick: () => { st.filter = k; remember('ordersFilter', k); drawList(); },
      }, names[k], ' ', h('b', null, g[k].length)))),
      h('p', { class: 'small muted' }, 'Tap an order to pack it. With a barcode gun you can also scan a piece here to open the order it belongs to.'),
      list.length ? h('div', { class: 'order-list' }, list.map(orderTile)) : h('div', { class: 'card empty' }, icon('box', 'big'), h('p', null, 'Nothing here.')));
    S.codeHandler = (code) => {
      code = String(code).trim().toUpperCase();
      if (IP_NUMBER.test(code)) { beep(false); toast('Open the order first, then scan its India Post barcode.', 'error'); return; }
      const want = st.data.orders.filter((o) => o.state === 'To pack' && o.lines.some((l) => l.status === 'Open' && String(l.code).toUpperCase() === code && l.packed < l.qty));
      if (!want.length) { beep(false); toast('No order waiting to be packed has ' + code + '.', 'error'); return; }
      beep(true);
      if (want.length > 1) toast(want.length + ' orders need ' + code + '. Opening the oldest.', 'ok');
      go('orders/' + want[0].id);
    };
  }

  function orderTile(o) {
    const pieces = o.lines.reduce((t, l) => t + l.qty, 0);
    const packed = o.lines.reduce((t, l) => t + Math.min(l.packed, l.qty), 0);
    const missing = o.lines.some((l) => l.status === 'Open' && l.missing > 0);
    const kol = o.lines.some((l) => l.status === 'Open' && l.toPackKol > 0);
    return h('a', { class: 'card order-tile', href: '#orders/' + o.id },
      h('div', { class: 'row between' }, h('b', { class: 'order-name' }, o.name), stateBadge(o.state)),
      o.customer ? h('div', { class: 'small' }, o.customer.name, ' · ', o.customer.city, ' ', o.customer.pin, ' · ', h('b', null, o.customer.pay)) : null,
      h('div', { class: 'small muted' }, String(o.created).slice(0, 16), ' · ', pieces, pieces === 1 ? ' piece' : ' pieces',
        o.state === 'To pack' ? ' · ' + packed + ' packed' : '', o.tracking ? ' · ' + o.tracking : ''),
      h('div', { class: 'thumbs' }, o.lines.map((l) => thumb(l.code))),
      missing ? h('div', { class: 'small error' }, icon('warn'), ' A piece is not in hand') : null,
      kol ? h('div', { class: 'small warnc' }, 'A piece is in Kolkata') : null);
  }

  /* ---------------------------------------------------------------- one order */

  function drawOrder(o) {
    const open = o.lines.some((l) => l.status === 'Open');
    const codeInput = h('input', {
      class: 'input mono code-input', placeholder: 'Scan or type a piece code or the India Post number', autocomplete: 'off',
      autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'go', 'aria-label': 'Code',
    });
    const timing = new KeyTiming();
    codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submit(); } else if (e.key.length === 1) timing.key();
    });
    function submit() {
      const v = codeInput.value.trim().toUpperCase();
      if (!v) return;
      const how = timing.wasScanner() ? 'scan' : 'typed';
      timing.reset();
      codeInput.value = '';
      onCode(v, how);
    }
    const video = h('video', { class: 'cam-video', playsinline: true, muted: true });
    const camMsg = h('div', { class: 'cam-msg' }, 'Camera is off');
    const camBtn = h('button', { class: 'btn primary', onclick: () => (cam && cam.running ? camOff() : camOn()) }, icon('camera'), 'Start camera');
    async function camOn() {
      camMsg.textContent = 'Starting camera…';
      try {
        cam = cam || new CameraScanner(video, (c, how) => onCode(c, how));
        cam.video = video;
        cam.onCode = (c, how) => onCode(c, how);
        await cam.start();
        camMsg.hidden = true;
        put(camBtn, icon('close'), 'Stop camera');
        remember('camOn', true);
      } catch (e) {
        camMsg.textContent = e.message;
        toast(e.message, 'error');
      }
    }
    function camOff() {
      stopCam();
      camMsg.hidden = false;
      camMsg.textContent = 'Camera is off';
      put(camBtn, icon('camera'), 'Start camera');
      remember('camOn', false);
    }

    const trackInput = h('input', { class: 'input mono', placeholder: 'EM123456789IN', value: '', autocapitalize: 'characters', 'aria-label': 'India Post number' });
    const trackBox = h('div', { class: 'track' },
      o.tracking
        ? h('div', null, h('div', { class: 'row gap wrap' }, icon('truck'), h('b', { class: 'mono' }, o.tracking),
          h('span', { class: 'small muted' }, o.trackingHow)),
        o.event ? h('div', { class: 'small' }, 'India Post: ', o.event) : null,
        open ? h('button', { class: 'btn small ghost', onclick: () => setTracking('', 'manual') }, 'Remove number') : null)
        : open ? h('div', null, h('p', { class: 'small muted' }, 'No India Post number yet. Scan the barcode on the parcel or type it.',
          st.data.barcode ? ' It is also picked up from the Barcode sheet once the parcel is booked.' : ''),
        h('div', { class: 'row gap' }, trackInput, h('button', { class: 'btn', onclick: () => setTracking(trackInput.value, 'typed') }, 'Save'))) : null);

    const manage = can('orders:manage') ? h('div', { class: 'row gap wrap' },
      o.state === 'To pack' ? h('button', { class: 'btn small', onclick: markPacked }, 'Mark packed without scanning') : null,
      o.state === 'Not marked shipped' ? h('button', { class: 'btn small primary', onclick: fulfil }, icon('sync'), 'Try marking shipped again') : null) : null;

    put(body,
      h('a', { href: '#orders', class: 'back' }, icon('back'), 'All orders'),
      h('div', { class: 'scan-grid' },
        h('div', { class: 'scan-left' },
          h('section', { class: 'card' },
            h('div', { class: 'row between' }, h('h2', { class: 'order-name big' }, o.name), stateBadge(o.state)),
            h('div', { class: 'small muted' }, 'Ordered ', String(o.created).slice(0, 16)),
            o.customer ? h('div', { class: 'customer' },
              h('div', null, h('b', null, o.customer.name)),
              h('div', null, o.customer.city, ' ', o.customer.pin),
              h('div', { class: o.customer.pay.startsWith('COD') ? 'cod' : 'small muted' }, o.customer.pay))
              : h('p', { class: 'small muted' }, 'Customer details come from the Barcode sheet.'),
            o.state === 'Shipped' ? h('p', { class: 'ok' }, icon('check'), ' Marked shipped on the website; the customer got an email. ',
              h('span', { class: 'small muted' }, o.fulfilled)) : null,
            o.state === 'Not marked shipped' ? h('p', { class: 'error small' }, icon('warn'), ' The website did not accept it: ', o.fulfilled.replace(/^error: /, '')) : null,
            trackBox, manage),
          open ? h('section', { class: 'card cam-card' },
            h('div', { class: 'cam' }, video, h('div', { class: 'cam-guide' }), camMsg),
            h('div', { class: 'row gap' }, camBtn),
            h('div', { class: 'row gap code-row' }, codeInput, h('button', { class: 'btn', onclick: submit }, 'Go')),
            h('p', { class: 'help' }, 'Scan each piece as it goes into the parcel, then the India Post barcode.')) : null),
        h('div', { class: 'scan-right' }, h('section', { class: 'card' }, h('h3', null, 'Pieces'), o.lines.map((l) => lineRow(o, l))))));

    S.codeHandler = onCode;
    if (open && recall('camOn', false)) camOn();

    async function onCode(code, how) {
      code = String(code).trim().toUpperCase().replace(/\s+/g, '');
      if (st.busy) return;
      if (IP_NUMBER.test(code)) { setTracking(code, how === 'scan' ? 'scan' : 'typed'); return; }
      const s = catalog.find(code);
      if (!s) { beep(false); toast('No size has the code ' + code + '.', 'error'); return; }
      await act('orderPack', { orderId: o.id, code, method: how, clientId: uuid() }, (n) => {
        const line = n.lines.find((l) => String(l.code).toUpperCase() === code);
        return line ? `${code} packed (${Math.min(line.packed, line.qty)} of ${line.qty})` : 'Packed.';
      });
    }
  }

  async function act(action, params, okText) {
    st.busy = true;
    try {
      const n = await call(action, params);
      beep(true);
      replace(n);
      if (okText) toast(typeof okText === 'function' ? okText(n) : okText, 'ok');
      if (n.state === 'Shipped') toast(n.name + ' is marked shipped. The customer gets an email.', 'ok');
      draw();
      return n;
    } catch (e) {
      beep(false);
      toast(e.offline ? 'No signal: nothing was saved. Scan it again when there is a signal.' : e.retry ? 'STOCKSHELF is busy. Scan it again in a moment.' : e.message, 'error');
      return null;
    } finally {
      st.busy = false;
    }
  }

  function setTracking(number, how) {
    const o = find(openId);
    return act('orderTracking', { orderId: o.id, number: String(number || '').trim(), method: how }, number ? 'India Post number saved.' : 'Number removed.');
  }

  async function markPacked() {
    const o = find(openId);
    const ok = await dialog('Mark ' + o.name + ' packed?', h('p', null, 'Every piece counts as packed, without scanning. Use this only for a parcel already packed.'),
      [{ label: 'Mark packed', value: true, kind: 'primary' }, { label: 'Cancel', value: false }]);
    if (ok) act('orderMarkPacked', { orderId: o.id }, 'Marked packed.');
  }

  function fulfil() {
    const o = find(openId);
    act('orderFulfil', { orderId: o.id });
  }

  function lineRow(o, l) {
    const s = catalog.find(l.code);
    const done = l.packed >= l.qty;
    const isOpen = l.status === 'Open';
    const toPack = l.toPackCp + l.toPackKol + l.missing;
    const place = l.toPackKol > 0 && l.toPackCp === 0 ? 'Kolkata' : 'CP Tank';
    const otherPlace = place === 'Kolkata' ? 'CP Tank' : 'Kolkata';
    const otherHas = place === 'Kolkata' ? l.shelfCp : l.shelfKol;
    const switchPlace = async (v) => {
      if (v === place) return;
      const n = await act('orderPlace', { lineId: l.id, place: v });
      if (n && n.confirm) {
        const yes = await dialog('Is the piece at ' + v + '?', h('p', null, n.confirm),
          [{ label: 'Yes, it was moved there', value: true, kind: 'primary' }, { label: 'No', value: false }]);
        if (yes) act('orderPlace', { lineId: l.id, place: v, moved: true }, 'Place changed.');
      } else if (n) toast('The piece for ' + o.name + ' is now taken from ' + v + '.', 'ok');
    };
    return h('div', { class: 'order-line' + (done ? ' done' : '') },
      s && s.image ? h('img', { src: shopifyImg(s.image, 120), alt: '' }) : h('div', { class: 'thumb-empty' }),
      h('div', { class: 'grow' },
        h('div', { class: 'ellipsis' }, l.item),
        h('div', { class: 'mono small' }, l.code || 'no code yet'),
        h('div', { class: 'small' + (done ? ' ok' : '') }, done ? icon('check') : null, ' Packed ', Math.min(l.packed, l.qty), ' of ', l.qty,
          l.status !== 'Open' ? ' · ' + (l.status === 'Done' ? 'shipped' : l.status.toLowerCase()) : ''),
        isOpen && toPack > 0 && l.code ? h('div', { class: 'row gap wrap place-row' }, h('span', { class: 'small muted' }, 'Piece is at'),
          seg(S.me.locations, place, switchPlace)) : null,
        isOpen && l.missing > 0 ? h('div', { class: 'small error' }, icon('warn'), ' ', l.missing, ' not in hand at ', place,
          otherHas > 0 ? ` · ${otherPlace} has ${otherHas}: switch if it is there` : ' · it is packed as found when you scan it') : null,
        l.note && !/^Not in hand|not in hand/.test(l.note) ? h('div', { class: 'small warnc' }, l.note) : null),
      isOpen && l.packed > 0 ? h('button', { class: 'btn small ghost', title: 'Take one piece out of the parcel',
        onclick: () => act('orderUnpack', { lineId: l.id }, 'Taken out of the parcel.') }, 'Take out') : null);
  }

  if (st.data) draw(); else put(body, h('p', { class: 'muted' }, 'Loading orders…'));
  load();
  const timer = setInterval(() => { if (!document.hidden && !st.busy && !openId) load(); }, 120000);
  return () => { clearInterval(timer); stopCam(); S.codeHandler = null; };
}

function stateBadge(state) {
  return h('span', { class: 'badge ' + (STATE_CLASS[state] || '') }, state);
}

function thumb(code) {
  const s = catalog.find(code);
  return s && s.image ? h('img', { class: 'thumb', src: shopifyImg(s.image, 80), alt: '', loading: 'lazy' }) : h('span', { class: 'thumb thumb-empty' });
}
