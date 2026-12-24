// The Scan screen: pick what is happening (received, shop sale, packing...), scan pieces onto a list (or save
// each scan straight away), and STOCKSHELF sends each change to the sheet (and the website) in order.
import { h, put, add, clear, icon, proofMark, toast, beep, dialog, shopifyImg, designNo } from '../ui.js';
import { catalog, queue, call } from '../api.js';
import { CameraScanner, KeyTiming } from '../scanner.js';
import { S, ACTIONS, ORDER_SOURCES, can, remember, recall } from '../state.js';
import { productCard, priceSmall, locKey } from '../components.js';
import { scanSwitch } from './sell.js';

const sizes = (n) => n + (n === 1 ? ' size' : ' sizes');

let cam = null;

export function stopCamera() {
  if (cam) cam.stop();
}

export function renderScan(view, opts = {}) {
  const allowed = S.me.actions;
  const saved = recall('scan', {});
  // The list of scanned pieces waiting for Save. Kept on this phone for each person, so it survives
  // leaving the page, a reload or no signal.
  const listKey = 'scanList:' + S.me.email;
  const list = Object.assign({ lines: [], last: '', orderRef: '', returnDamaged: false }, recall(listKey, {}));
  const st = {
    action: allowed.includes(opts.action) ? opts.action : allowed.includes(saved.action) ? saved.action : allowed[0],
    location: S.me.locations.includes(saved.location) ? saved.location : S.me.locations[0],
    toLocation: S.me.locations.includes(saved.toLocation) ? saved.toLocation : S.me.locations[1],
    mode: saved.mode === 'fast' && !list.lines.length ? 'fast' : 'list',
    source: ORDER_SOURCES.some((o) => o.value === saved.source) && saved.source !== 'website' ? saved.source : ORDER_SOURCES[0].value,
    orderRef: list.lines.length ? list.orderRef || '' : '',
    returnDamaged: list.lines.length ? !!list.returnDamaged : false, // a return that came back damaged goes to the Damaged count
    // The action picker folds into one line once chosen, so the camera sits near the top on phones.
    open: !allowed.includes(opts.action) && !allowed.includes(saved.action) && allowed.length > 1,
    current: null, // the piece on screen waiting for Save (hand correction)
    last: null, // the last piece saved in fast mode
  };
  // A list waiting for Save comes back as it was left, even if someone else used Scan on this phone since.
  if (list.lines.length && list.action && allowed.includes(list.action) && !['COUNT', 'ADJUST'].includes(list.action)) {
    st.action = list.action;
    if (S.me.locations.includes(list.location)) st.location = list.location;
    if (S.me.locations.includes(list.toLocation)) st.toLocation = list.toLocation;
    if (ORDER_SOURCES.some((o) => o.value === list.source)) st.source = list.source;
    st.open = false;
  } else if (list.lines.length && ['COUNT', 'ADJUST'].includes(st.action)) {
    st.action = allowed.find((a) => !['COUNT', 'ADJUST'].includes(a)) || st.action;
  }
  if (st.toLocation === st.location) st.toLocation = S.me.locations.find((l) => l !== st.location);
  const count = recall('count', { location: st.location, lines: {} });
  let dead = false;
  // STOCKSHELF open in a second browser tab on this phone: when the list or count changes there, show it here too,
  // so this tab never writes back an older list.
  const onStorage = (e) => {
    if (dead || !e.key) return;
    if (e.key === 'ss_' + listKey) {
      const fresh = recall(listKey, {});
      list.lines = fresh.lines || [];
      list.last = fresh.last || '';
      drawMiddle();
    } else if (e.key === 'ss_count') {
      const fresh = recall('count', { location: count.location, lines: {} });
      count.location = fresh.location || count.location;
      count.lines = fresh.lines || {};
      drawMiddle();
    }
  };
  window.addEventListener('storage', onStorage);

  function keep() {
    remember('scan', { action: st.action, location: st.location, toLocation: st.toLocation, mode: st.mode, source: st.source });
    if (list.lines.length) saveList();
  }
  function saveList() {
    Object.assign(list, { action: st.action, location: st.location, toLocation: st.toLocation, source: st.source,
      orderRef: st.orderRef, returnDamaged: st.returnDamaged });
    remember(listKey, list);
  }
  const usesList = () => st.mode === 'list' && !['COUNT', 'ADJUST'].includes(st.action);

  const controls = h('section', { class: 'card scan-controls' });
  const camBox = h('section', { class: 'card cam-card' });
  const middle = h('section', { class: 'scan-middle' });
  const recent = h('section', { class: 'card recent' });
  put(view, scanSwitch('scan'), h('div', { class: 'scan-grid' }, h('div', { class: 'scan-left' }, controls, camBox), h('div', { class: 'scan-right' }, middle, recent)));

  /* ---------------------------------------------------------------- what is happening */

  function drawControls() {
    const groups = [
      ['In', allowed.filter((a) => ACTIONS[a].dir > 0)],
      ['Out', allowed.filter((a) => ACTIONS[a].dir < 0)],
      ['Other', allowed.filter((a) => ACTIONS[a].dir === 0)],
    ].filter((g) => g[1].length);
    const a = ACTIONS[st.action];
    if (!st.open) {
      const where = st.action === 'TRANSFER' ? st.location + ' → ' + st.toLocation : st.action === 'COUNT' ? count.location
        : st.action === 'WRITE_OFF' ? 'From the Damaged count'
          : st.location + (st.action === 'RETURN' ? (st.returnDamaged ? ' · damaged, kept aside' : ' · good, back on the shelf') : '');
      const how = ['COUNT', 'ADJUST'].includes(st.action) ? '' : st.mode === 'fast' ? ' · saves on scan' : ' · list, then Save';
      put(controls,
        h('div', { class: 'row between' },
          h('div', { class: 'grow' },
            h('span', { class: 'action-pill ' + dirClass(st.action) }, a.label),
            h('div', { class: 'small muted' }, where, how)),
          allowed.length > 1 || st.action !== 'COUNT' ? h('button', { class: 'btn small', onclick: () => { st.open = true; drawControls(); } }, 'Change') : null),
        st.action === 'PACK' ? packPicker() : null,
        st.action === 'RETURN' ? returnPicker() : null);
      return;
    }
    put(controls,
      allowed.length > 1 ? h('div', { class: 'chip-groups' }, groups.map(([name, list]) => h('div', { class: 'chip-group' },
        h('div', { class: 'chip-group-name' }, name),
        h('div', { class: 'chips' }, list.map((x) => h('button', {
          class: 'chip ' + dirClass(x) + (x === st.action ? ' on' : ''), 'aria-pressed': x === st.action ? 'true' : 'false',
          onclick: () => setAction(x),
        }, ACTIONS[x].label)))))) : h('div', { class: 'only-action' }, h('b', null, a.label)),
      h('p', { class: 'help' }, a.help),
      st.action === 'WRITE_OFF' ? null : placePicker(),
      st.action === 'PACK' ? packPicker() : null,
      st.action === 'RETURN' ? returnPicker() : null,
      ['COUNT', 'ADJUST'].includes(st.action) ? null : modePicker(),
      h('button', { class: 'btn primary done-btn', onclick: () => { st.open = false; drawControls(); } }, icon('check'), 'Done'));
  }

  function placePicker() {
    const locs = S.me.locations;
    if (st.action === 'TRANSFER') {
      return h('div', { class: 'row gap wrap' },
        field('From', seg(locs, st.location, (v) => { st.location = v; if (st.toLocation === v) st.toLocation = locs.find((l) => l !== v); keep(); drawControls(); })),
        field('To', seg(locs, st.toLocation, (v) => { st.toLocation = v; if (st.location === v) st.location = locs.find((l) => l !== v); keep(); drawControls(); })));
    }
    return field('Place', seg(locs, st.action === 'COUNT' ? count.location : st.location, (v) => {
      if (st.action === 'COUNT') {
        if (Object.keys(count.lines).length && count.location !== v) {
          toast('Save or clear the count for ' + count.location + ' first.', 'error');
          return;
        }
        count.location = v;
        saveCount();
      }
      st.location = v;
      keep();
      drawControls();
      drawMiddle();
    }));
  }

  function packPicker() {
    const src = ORDER_SOURCES.find((o) => o.value === st.source) || ORDER_SOURCES[0];
    return h('div', null,
      field('Order from', seg(ORDER_SOURCES.map((o) => o.value), st.source, (v) => { if (v !== st.source) st.orderRef = ''; st.source = v; keep(); drawControls(); },
        ORDER_SOURCES.map((o) => o.label))),
      h('p', { class: 'help' }, src.help),
      field('Order no. (optional)', h('input', {
        class: 'input', value: st.orderRef, placeholder: st.source === 'website' ? '#1234' : 'Name or number',
        oninput: (e) => { st.orderRef = e.target.value; if (list.lines.length) saveList(); },
      })));
  }

  function returnPicker() {
    return field(usesList() ? 'The pieces are' : 'The piece is', seg(['good', 'damaged'], st.returnDamaged ? 'damaged' : 'good', (v) => {
      st.returnDamaged = v === 'damaged'; if (list.lines.length) saveList(); drawControls(); drawMiddle();
    }, ['Good: back on the shelf', 'Damaged: keep aside']));
  }

  function modePicker() {
    return field('After each scan', seg(['list', 'fast'], st.mode, (v) => {
      if (v === 'fast' && list.lines.length) { toast('Save or clear your list first.', 'error'); return; }
      st.mode = v; keep(); drawControls(); drawMiddle();
    }, ['Put it on a list, then I tap Save', 'Save straight away']));
  }

  function setAction(x) {
    if (st.current) { toast('Save or cancel the piece on screen first.', 'error'); return; }
    // The list can change to another kind of change before Save, but not to a count or a hand correction.
    if (list.lines.length && ['COUNT', 'ADJUST'].includes(x)) { toast('Save or clear your list first.', 'error'); return; }
    st.action = x;
    st.orderRef = '';
    keep();
    drawControls();
    drawMiddle();
  }

  /* ---------------------------------------------------------------- camera and code box */

  const video = h('video', { class: 'cam-video', playsinline: true, muted: true });
  const camMsg = h('div', { class: 'cam-msg' }, 'Camera is off');
  const torchBtn = h('button', { class: 'btn icon-btn', hidden: true, title: 'Torch', onclick: () => {
    torchOn = !torchOn; cam.torch(torchOn).catch(() => {}); torchBtn.classList.toggle('on', torchOn);
  } }, icon('flash'));
  let torchOn = false;
  const camBtn = h('button', { class: 'btn primary', onclick: () => (cam && cam.running ? camOff() : camOn()) }, icon('camera'), 'Start camera');
  const codeInput = h('input', {
    class: 'input mono code-input', placeholder: 'Type or scan a code (KH-0477-M)', autocomplete: 'off', autocapitalize: 'characters',
    spellcheck: 'false', enterkeyhint: 'go', 'aria-label': 'Code',
  });
  const timing = new KeyTiming();
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitBox();
    } else if (e.key.length === 1) timing.key();
  });
  function submitBox() {
    const v = codeInput.value.trim().toUpperCase();
    if (!v) return;
    const how = timing.wasScanner() ? 'scan' : 'typed';
    timing.reset();
    codeInput.value = '';
    onCode(v, how);
  }
  add(camBox, 
    h('div', { class: 'cam' }, video, h('div', { class: 'cam-guide' }), camMsg),
    h('div', { class: 'row gap' }, camBtn, torchBtn),
    h('div', { class: 'row gap code-row' }, codeInput, h('button', { class: 'btn', onclick: submitBox }, 'Go')),
    h('p', { class: 'help' }, 'Typed codes are marked ', proofMark('typed', true), '. Scanned ones are marked ', proofMark('scan', true), '.'));

  async function camOn() {
    camMsg.textContent = 'Starting camera…';
    camMsg.hidden = false;
    try {
      cam = cam || new CameraScanner(video, onCode);
      // The camera is kept between visits to Scan: it must send its codes to this screen, not to one drawn earlier.
      cam.onCode = (code, how) => onCode(code, how);
      cam.video = video;
      await cam.start();
      if (dead) return;
      camMsg.hidden = true;
      put(camBtn, icon('close'), 'Stop camera');
      torchBtn.hidden = !cam.hasTorch;
      remember('camOn', true);
    } catch (e) {
      camMsg.textContent = e.message;
      toast(e.message, 'error');
      remember('camOn', false);
    }
  }
  function camOff() {
    stopCamera();
    camMsg.hidden = false;
    camMsg.textContent = 'Camera is off';
    camMsg.hidden = false;
    put(camBtn, icon('camera'), 'Start camera');
    torchBtn.hidden = true;
    remember('camOn', false);
  }
  if (recall('camOn', false)) camOn();
  // The camera is switched off when the phone locks or another app opens; switch it back on after.
  const onVisible = () => {
    if (document.hidden) return;
    if (recall('camOn', false) && !(cam && cam.running)) camOn();
  };
  document.addEventListener('visibilitychange', onVisible);

  /* ---------------------------------------------------------------- a code came in */

  function onCode(code, how) {
    if (dead) return; // this screen was closed
    const s = catalog.find(code);
    if (!s) {
      beep(false);
      showNotFound(code);
      return;
    }
    if (st.action === 'COUNT') { addToCount(s, how); return; }
    if (st.action === 'ADJUST') {
      if (st.current) {
        beep(st.current.s.code === s.code);
        if (st.current.s.code !== s.code) toast('Save or cancel ' + st.current.s.code + ' first.', 'error');
        return;
      }
      beep(true);
      st.current = { s, qty: 1, how, counted: can('stock:view') && s[locKey(st.location)] !== null ? s[locKey(st.location)] : '' };
      drawMiddle();
      return;
    }
    if (st.mode === 'fast') {
      beep(true);
      st.last = { s, item: send(s, 1, how) };
      drawMiddle();
      return;
    }
    addToList(s, how);
  }
  S.codeHandler = onCode;

  function showNotFound(code) {
    put(middle, h('div', { class: 'card notfound' },
      h('h3', null, icon('warn'), ' No size has the code ', h('span', { class: 'mono' }, code)),
      h('p', null, 'Check the sticker. If this is a product added to the website today, it gets its code tonight; an Admin or Editor can also press "Check for new products" in Admin.'),
      h('button', { class: 'btn', onclick: () => drawMiddle() }, 'OK')));
    requestAnimationFrame(() => middle.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  }

  /* ---------------------------------------------------------------- one piece on screen */

  function drawMiddle() {
    clear(middle);
    if (st.action === 'COUNT') { add(middle, countPanel()); return; }
    if (usesList()) { add(middle, listPanel()); return; }
    if (st.current) {
      add(middle, currentPanel());
      requestAnimationFrame(() => middle.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
      return;
    }
    if (st.last) {
      const it = queue.items.find((i) => i.id === st.last.item.id) || st.last.item;
      add(middle, h('div', { class: 'card last' }, h('div', { class: 'last-head' }, statusIcon(it), ' ', it.label.text), productCard(st.last.s)));
      return;
    }
    add(middle, h('div', { class: 'card empty' }, icon('scan', 'big'), h('p', null,
      st.action === 'ADJUST' ? 'Scan a sticker. The piece shows here; type how many there are, then tap Save.'
        : 'Scan pieces one after another. Each scan is saved straight away.')));
  }

  /* ---------------------------------------------------------------- the list of scanned pieces */

  function addToList(s, how) {
    let line = list.lines.find((l) => l.code === s.code);
    if (line) {
      line.qty = Math.min(500, line.qty + 1);
      line.how = worse(line.how, how);
    } else {
      line = { code: s.code, qty: 1, how };
      list.lines.push(line);
    }
    line.at = Date.now();
    list.last = s.code;
    saveList();
    beep(true);
    drawMiddle();
    // The newest line is at the top of the list, just under the camera: scroll only if it is out of sight.
    requestAnimationFrame(() => { const f = middle.querySelector('.fresh'); if (f) f.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
  }

  function listPanel() {
    const a = ACTIONS[st.action];
    const lines = list.lines.slice().sort((x, y) => y.at - x.at); // the last one scanned on top
    const pieces = lines.reduce((t, l) => t + l.qty, 0);
    const seeStock = can('stock:view');
    const lk = locKey(st.location);
    const rows = lines.map((line) => {
      const s = catalog.find(line.code);
      const d = (s && s.design) || {};
      const fresh = line.code === list.last;
      const step = (n) => {
        const before = line.qty;
        line.qty = Math.max(1, Math.min(500, line.qty + n));
        handStep(line, line.qty - before);
        saveList();
        drawMiddle();
      };
      const drop = () => {
        list.lines = list.lines.filter((l) => l !== line);
        if (list.last === line.code) list.last = '';
        saveList();
        drawMiddle();
      };
      const have = s && seeStock && st.action !== 'WRITE_OFF' ? s[lk] : null;
      const ns = s && seeStock && st.action !== 'WRITE_OFF' ? s.ns || 0 : 0;
      // A piece not scanned yet can still go out: it is matched with Shopify's count. A move needs pieces in hand.
      const short = a.dir < 0 ? have !== null && have !== undefined && have + ns < line.qty
        : st.action === 'TRANSFER' ? have !== null && have !== undefined && have < line.qty : false;
      return h('div', { class: 'count-line scan-line' + (fresh ? ' fresh' : '') },
        s && s.image ? h('img', { src: shopifyImg(s.image, 120), alt: '' }) : h('div', { class: 'thumb-empty' }),
        h('div', { class: 'grow' },
          h('div', { class: 'mono small' }, line.code, ' ', proofMark(proofOf(line)), fresh ? h('span', { class: 'just' }, 'just scanned') : null),
          h('div', { class: 'ellipsis' }, s ? designNo(d.no) + ' ' + (d.title || '') : 'This code is not in the product list any more'),
          priceSmall(s),
          h('div', { class: 'small muted' }, s ? [s.colour, s.size].filter(Boolean).join(' · ') : '',
            have !== null && have !== undefined ? h('span', { class: short ? 'warnc' : '' }, ` · ${st.location} has ${have}`) : null,
            ns ? h('span', { class: 'notscanned' }, ` · ${ns} not scanned`) : null)),
        h('div', { class: 'line-ctl' },
          h('button', { class: 'btn icon-btn', 'aria-label': 'One less', onclick: () => step(-1) }, icon('minus')),
          h('span', { class: 'qty' }, line.qty),
          h('button', { class: 'btn icon-btn', 'aria-label': 'One more', onclick: () => step(1) }, icon('plus')),
          h('button', { class: 'btn icon-btn ghost', 'aria-label': 'Take ' + line.code + ' off the list', title: 'Take off the list', onclick: drop }, icon('close'))));
    });
    const sign = a.dir > 0 ? '+' : a.dir < 0 ? '−' : '';
    const saveLabel = !pieces ? 'Save' : st.action === 'TRANSFER' ? `Move ${pieces} to ${st.toLocation}` : `Save · ${a.short} ${sign}${pieces}`;
    return h('div', { class: 'card count scan-list' },
      h('div', { class: 'row between' }, h('h3', null, 'Your list'),
        h('span', { class: 'muted' }, `${pieces} ${pieces === 1 ? 'piece' : 'pieces'} · ${sizes(lines.length)}`)),
      lines.length ? h('div', { class: 'count-list' }, rows)
        : h('div', { class: 'empty small' }, icon('scan', 'big'), h('p', null, 'Scan the pieces one after another. Each one goes on this list; tap Save when you are done.')),
      h('p', { class: 'help' }, 'Hold one sticker still between the dashed lines in the white box until it beeps. Stickers beside it are left alone. A new sticker adds a line; the same sticker again adds one more piece. Nothing goes to the sheet until you tap Save. The list stays on this phone until then.'),
      h('div', { class: 'row gap' },
        h('button', { class: 'btn primary grow ' + dirClass(st.action), disabled: !lines.length, onclick: saveAll }, icon('check'), saveLabel),
        h('button', { class: 'btn', disabled: !lines.length, onclick: clearList }, 'Clear')));
  }

  async function saveAll() {
    const known = list.lines.filter((l) => catalog.find(l.code));
    const unknown = list.lines.filter((l) => !catalog.find(l.code));
    if (!known.length) { toast('None of these codes is in the product list any more.', 'error'); return; }
    const pieces = known.reduce((t, l) => t + l.qty, 0);
    const a = ACTIONS[st.action];
    if (known.length > 1) {
      const where = st.action === 'TRANSFER' ? `${st.location} → ${st.toLocation}` : st.action === 'WRITE_OFF' ? 'from the Damaged count'
        : st.location + (st.action === 'RETURN' ? (st.returnDamaged ? ', damaged, kept aside' : ', good, back on the shelf') : '');
      const ok = await dialog('Save this list?', h('div', null,
        h('p', null, h('b', null, `${pieces} pieces`), ` (${sizes(known.length)}) · `, h('b', null, a.label), ' · ', where),
        st.action === 'PACK' ? h('p', { class: 'small muted' }, 'Order from ', st.source, st.orderRef ? ' · ' + st.orderRef : '') : null),
      [{ label: 'Save', value: true, kind: 'primary' }, { label: 'Not yet', value: false }]);
      if (!ok) return;
    }
    for (const line of known.slice().sort((x, y) => x.at - y.at)) send(catalog.find(line.code), line.qty, proofOf(line));
    list.lines = unknown;
    list.last = '';
    st.orderRef = '';
    saveList();
    toast(`Saved ${pieces} ${pieces === 1 ? 'piece' : 'pieces'} (${sizes(known.length)}). Sending to the sheet…`, 'ok');
    if (unknown.length) toast(`${unknown.length} code(s) are not in the product list any more and stay on the list.`, 'error');
    drawControls();
    drawMiddle();
    codeInput.focus({ preventScroll: true });
  }

  async function clearList() {
    const ok = await dialog('Clear this list?', h('p', null, 'The pieces on the list will be forgotten. Nothing is changed in the sheet.'),
      [{ label: 'Clear', value: true, kind: 'danger' }, { label: 'Keep', value: false }]);
    if (!ok) return;
    list.lines = [];
    list.last = '';
    saveList();
    drawMiddle();
  }

  /** A hand correction: one piece on screen, and the number of pieces there now. */
  function currentPanel() {
    const c = st.current;
    const inp = h('input', { class: 'input big-num', type: 'number', min: 0, max: 5000, inputmode: 'numeric', value: c.counted,
      oninput: (e) => { c.counted = e.target.value; } });
    setTimeout(() => inp.focus(), 50);
    return h('div', { class: 'card current' }, productCard(c.s),
      h('div', null, field('Pieces at ' + st.location + ' now', inp),
        h('p', { class: 'help' }, 'Saved as a hand change ', proofMark('manual'), '. Use a stock count with the scanner when you can.')),
      h('div', { class: 'row gap' },
        h('button', { class: 'btn primary grow ' + dirClass(st.action), onclick: saveCurrent }, icon('check'), 'Save correction'),
        h('button', { class: 'btn', onclick: () => { st.current = null; drawMiddle(); } }, 'Cancel')));
  }

  function saveCurrent() {
    const c = st.current;
    const n = Number(c.counted);
    if (c.counted === '' || !(n >= 0)) { toast('Enter how many pieces are there now.', 'error'); return; }
    send(c.s, 1, 'manual', Math.floor(n));
    st.last = null;
    st.current = null;
    drawMiddle();
    codeInput.focus({ preventScroll: true });
  }

  function send(s, qty, how, counted) {
    const p = { code: s.code, action: st.action, qty, location: st.location, method: how };
    if (st.action === 'TRANSFER') p.toLocation = st.toLocation;
    if (st.action === 'PACK') { p.orderSource = st.source; if (st.orderRef) p.orderRef = st.orderRef; }
    if (st.action === 'RETURN' && st.returnDamaged) p.damaged = true;
    if (counted !== undefined) p.counted = counted;
    const a = ACTIONS[st.action];
    const text = st.action === 'ADJUST' ? `Correction: ${counted} at ${st.location}`
      : st.action === 'TRANSFER' ? `Moved ${qty} · ${st.location} → ${st.toLocation}`
        : st.action === 'COUNT' ? `Counted ${counted} at ${st.location}`
          : st.action === 'WRITE_OFF' ? `Written off −${qty} damaged`
            : st.action === 'RETURN' && st.returnDamaged ? `Return, damaged +${qty} (kept aside)`
              : `${a.short} ${a.dir > 0 ? '+' : '−'}${qty} · ${st.location}`;
    return queue.add(p, { text, code: s.code, title: (s.design || {}).title, size: s.size, colour: s.colour, image: s.image });
  }

  /* ---------------------------------------------------------------- stock count */

  function saveCount() { remember('count', count); }

  function addToCount(s, how) {
    const line = count.lines[s.code] || { n: 0, how: 'scan', at: 0 };
    line.n += 1;
    line.how = worse(line.how, how);
    line.at = Date.now();
    count.lines[s.code] = line;
    count.location = st.location;
    saveCount();
    beep(true);
    drawMiddle();
  }

  function countPanel() {
    const codes = Object.keys(count.lines).sort((a, b) => count.lines[b].at - count.lines[a].at);
    const pieces = codes.reduce((t, c) => t + count.lines[c].n, 0);
    const seeStock = can('stock:view');
    const lk = locKey(count.location);
    const rows = codes.map((code) => {
      const s = catalog.find(code);
      const line = count.lines[code];
      const was = s && seeStock ? s[lk] : null;
      const ns = s && seeStock ? s.ns || 0 : 0;
      const step = (d) => {
        const before = line.n;
        line.n = Math.max(0, line.n + d);
        handStep(line, line.n - before);
        saveCount();
        drawMiddle();
      };
      return h('div', { class: 'count-line' },
        s && s.image ? h('img', { src: shopifyImg(s.image, 120), alt: '' }) : h('div', { class: 'thumb-empty' }),
        h('div', { class: 'grow' },
          h('div', { class: 'mono small' }, code, ' ', proofMark(proofOf(line, true))),
          h('div', { class: 'ellipsis' }, s ? designNo(s.design.no) + ' ' + s.design.title : '?'),
          priceSmall(s),
          h('div', { class: 'small muted' }, s ? [s.colour, s.size].filter(Boolean).join(' · ') : '',
            was !== null && was !== undefined ? h('span', { class: line.n === was ? 'ok' : 'warnc' }, ' · in hand ' + was) : null,
            ns ? h('span', { class: 'notscanned' }, ' · ' + ns + ' not scanned') : null)),
        h('button', { class: 'btn icon-btn', 'aria-label': 'One less', onclick: () => step(-1) }, icon('minus')),
        h('span', { class: 'qty' }, line.n),
        h('button', { class: 'btn icon-btn', 'aria-label': 'One more', onclick: () => step(1) }, icon('plus')));
    });
    return h('div', { class: 'card count' },
      h('div', { class: 'row between' }, h('h3', null, 'Counting at ' + count.location),
        h('span', { class: 'muted' }, `${pieces} ${pieces === 1 ? 'piece' : 'pieces'} · ${sizes(codes.length)}`)),
      h('p', { class: 'help' }, 'Scan every piece on the shelf, one by one. The sizes you scan become what you counted at ',
        count.location, '. When you save, you choose what happens to sizes you did not scan. Your count is kept on this phone until you save it.'),
      codes.length ? h('div', { class: 'count-list' }, rows) : h('div', { class: 'empty small' }, icon('scan', 'big'), h('p', null, 'Nothing counted yet.')),
      h('div', { class: 'row gap' },
        h('button', { class: 'btn primary grow', disabled: !codes.length, onclick: finishCount }, icon('check'), 'Save count'),
        h('button', { class: 'btn', disabled: !codes.length, onclick: clearCount }, 'Clear')));
  }

  async function finishCount() {
    const codes = Object.keys(count.lines);
    const loc = count.location;
    const lk = locKey(loc);
    const seeStock = can('stock:view');
    const scanned = new Set(codes);
    const designs = new Set(codes.map((c) => (catalog.find(c) || {}).productId).filter(Boolean));
    // Sizes not scanned that would become 0 with each choice (with stock numbers hidden, every size of the design).
    // Shopify's pieces not scanned yet were put at CP Tank at the start, so a full count there clears them too.
    const firstPlace = S.me.locations[0];
    const left = (s) => s[lk] > 0 || (loc === firstPlace && s.ns > 0);
    const notScanned = (s) => !scanned.has(s.code) && s.onWebsite !== 0 && (!seeStock || left(s));
    const sameDesigns = catalog.sizes.filter((s) => designs.has(s.productId) && notScanned(s));
    const everything = seeStock ? catalog.sizes.filter((s) => !scanned.has(s.code) && left(s)) : [];
    let pick = 'scanned';
    const choices = [
      ['scanned', 'Only the sizes I scanned', `${sizes(codes.length)} set to what you counted. Nothing else changes.`],
      ['designs', 'Also the other sizes of these designs', `Sizes of the same ${designs.size === 1 ? 'design' : designs.size + ' designs'} that you did not scan become 0 at ${loc}` +
        (sameDesigns.length ? ` (${sizes(sameDesigns.length)}).` : ' (none).')],
    ];
    if (seeStock) {
      choices.push(['all', `Everything at ${loc}`, `I counted the whole of ${loc}: every size I did not scan becomes 0 there (${sizes(everything.length)}).`]);
    }
    const box = h('div', { class: 'choices' }, choices.map(([v, label, help]) => h('label', { class: 'choice' },
      h('input', { type: 'radio', name: 'countpick', value: v, checked: v === pick, onchange: () => { pick = v; } }),
      h('span', null, h('b', null, label), h('div', { class: 'small muted' }, help)))));
    const ok = await dialog('Save this count?', h('div', null, h('p', null, `${sizes(codes.length)} counted at ${loc}.`), box),
      [{ label: 'Save count', value: true, kind: 'primary' }, { label: 'Not yet', value: false }]);
    if (!ok) return;
    const zero = pick === 'designs' ? sameDesigns : pick === 'all' ? everything : [];
    if (pick === 'all') {
      const sure = await dialog('Set ' + sizes(zero.length) + ' to 0?', h('div', null,
        h('p', null, 'Every size you did not scan becomes 0 at ', h('b', null, loc), '. Only do this after counting every shelf there.'),
        h('p', { class: 'small muted' }, 'The website goes down for these sizes too. Each change can be undone from Reports → Changes.')),
      [{ label: 'Yes, set them to 0', value: true, kind: 'danger' }, { label: 'Back', value: false }]);
      if (!sure) return;
    }
    const was = st.action;
    st.action = 'COUNT';
    const keepLoc = st.location;
    st.location = loc;
    for (const code of codes) {
      const s = catalog.find(code);
      if (s) send(s, 1, proofOf(count.lines[code], true), count.lines[code].n);
    }
    for (const s of zero) send(s, 1, 'manual', 0); // not scanned: marked as a hand change
    st.action = was;
    st.location = keepLoc;
    count.lines = {};
    saveCount();
    toast(`Count saved: ${sizes(codes.length)} counted${zero.length ? ', ' + zero.length + ' set to 0' : ''}. Sending to the sheet…`, 'ok');
    drawMiddle();
  }

  async function clearCount() {
    const ok = await dialog('Clear this count?', h('p', null, 'The pieces counted so far will be forgotten. Nothing is changed in the sheet.'),
      [{ label: 'Clear', value: true, kind: 'danger' }, { label: 'Keep', value: false }]);
    if (!ok) return;
    count.lines = {};
    saveCount();
    drawMiddle();
  }

  /* ---------------------------------------------------------------- recent changes */

  function drawRecent() {
    const mine = queue.items.filter((i) => i.email === S.me.email).slice(0, 25);
    const waiting = queue.pending();
    const others = queue.others();
    const otherCount = Object.values(others).reduce((t, n) => t + n, 0);
    put(recent, 
      h('div', { class: 'row between' }, h('h3', null, 'Recent'),
        waiting ? h('span', { class: 'badge badge-wait' }, icon('clock'), ` ${waiting} to send${queue.offline ? ' (no signal)' : ''}`) : null),
      otherCount ? h('p', { class: 'small warnc' }, icon('warn'), ' ', otherCount, ' change(s) made on this phone by ',
        Object.keys(others).map((e) => String(e).split('@')[0]).join(', '),
        ' are waiting. They are sent when that person signs in here again.') : null,
      mine.length ? h('ul', { class: 'recent-list' }, mine.map(recentItem)) : h('p', { class: 'muted small' }, 'Changes you make show here.'));
  }

  function canUndo(it) {
    const r = it.result;
    if (it.status !== 'done' || it.undone || !r || !r.undoable || !r.rows || !r.rows.length) return false;
    return can('undo') || Date.now() - it.at < (S.me.ownUndoMinutes || 15) * 60e3;
  }

  async function undoItem(it, btn) {
    const ok = await dialog('Undo this change?', h('p', null, h('b', null, it.label.text), ' · ', h('span', { class: 'mono' }, it.label.code),
      h('br'), 'The size goes back to how it was before, and the website too.'),
    [{ label: 'Undo it', value: true, kind: 'danger' }, { label: 'Keep', value: false }]);
    if (!ok) return;
    btn.disabled = true;
    try {
      const res = await call('undo', { rows: it.result.rows, code: it.label.code });
      catalog.update(res);
      queue.undone(it.id);
      toast('Undone.', 'ok');
    } catch (e) {
      btn.disabled = false;
      toast(e.message, 'error');
    }
  }

  function recentItem(it) {
    const r = it.result;
    const webErr = r && r.moves && r.moves.find((m) => String(m.website).startsWith('error'));
    const found = r && r.moves && r.moves.length > 1 && r.moves[0].action === 'RECEIVE' && !r.forOrders && !r.shopifyHad;
    const undoBtn = canUndo(it) ? h('button', { class: 'btn small', title: 'Undo this change' }, icon('undo'), 'Undo') : null;
    if (undoBtn) undoBtn.addEventListener('click', () => undoItem(it, undoBtn));
    return h('li', { class: 'recent-item st-' + it.status + (it.undone ? ' undone' : '') },
      statusIcon(it),
      h('div', { class: 'grow' },
        h('div', null, h('b', null, it.label.text), ' ', h('span', { class: 'mono small' }, it.label.code), it.undone ? h('span', { class: 'small muted' }, ' · undone') : null),
        h('div', { class: 'small muted ellipsis' }, [it.label.title, it.label.colour, it.label.size].filter(Boolean).join(' · ')),
        r && r.total !== null && r.total !== undefined ? h('div', { class: 'small' }, `Now in hand: CP Tank ${r.cp} · Kolkata ${r.kol}`, r.damaged ? ` · damaged ${r.damaged}` : '',
          r.ns ? h('span', { class: 'notscanned' }, ` · ${r.ns} not scanned`) : null) : null,
        r && r.shopifyHad && r.total !== null && r.total !== undefined ? h('div', { class: 'small ok' }, `First scan of this size: matched with Shopify's ${r.shopifyHad}.`) : null,
        found ? h('div', { class: 'small warnc' }, 'The sheet had fewer, so a found piece was added first.') : null,
        r && r.forOrders ? h('div', { class: 'small ok' }, r.forOrders.map((o) => `${o.n} went to online order ${o.order} (it was waiting)`).join(' · '), '. Pack it in Orders.') : null,
        r && r.keptForOrders ? h('div', { class: 'small muted' }, `${r.keptForOrders} on the shelf is kept for online orders not packed yet, so it is not in the count.`) : null,
        webErr ? h('div', { class: 'small error' }, icon('warn'), ' Website not updated: ', webErr.website.replace(/^error: /, ''), '. An Admin or Editor can retry it in Admin.') : null,
        r && r.renameRequested ? h('div', { class: 'small ok' }, 'Asked the Admin to rename this design to Ready to ship.') : null,
        it.status === 'waiting' && it.error ? h('div', { class: 'small warnc' }, 'STOCKSHELF was busy. Trying again by itself…') : null,
        it.status === 'error' ? h('div', { class: 'small error' }, it.error) : null),
      h('div', { class: 'small muted nowrap' }, new Date(it.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })),
      it.status === 'error' ? h('div', { class: 'col gap' },
        h('button', { class: 'btn small', onclick: () => queue.retry(it.id) }, icon('sync'), 'Try again'),
        h('button', { class: 'btn small ghost', onclick: () => queue.dismiss(it.id) }, 'Dismiss')) : undoBtn);
  }

  function onQueue(done) {
    drawRecent();
    if (st.last) drawMiddle();
    if (done && done.status === 'error') { beep(false); toast(done.label.code + ': ' + done.error, 'error'); }
    if (done && done.result && done.result.renameRequested) toast('Asked the Admin to rename this design to Ready to ship.', 'ok');
  }
  queue.listeners.add(onQueue);

  drawControls();
  drawMiddle();
  drawRecent();
  queue.run();

  return () => {
    dead = true;
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('storage', onStorage);
    queue.listeners.delete(onQueue);
    if (S.codeHandler === onCode) S.codeHandler = null;
    stopCamera();
  };
}

/* ------------------------------------------------------------------ small helpers */

function dirClass(a) {
  const d = ACTIONS[a].dir;
  return d > 0 ? 'in' : d < 0 ? 'out' : 'other';
}

/**
 * A line remembers how its pieces were read (scan or typed) and how many were added with + (line.plus).
 * + adds a piece nobody scanned: the line becomes a hand change. − takes a piece off: first one added with +,
 * else one that was read twice by mistake, so the pieces left keep their Scanned mark.
 */
function handStep(line, d) {
  if (d > 0) line.plus = (line.plus || 0) + d;
  else if (d < 0 && line.plus) line.plus = Math.max(0, line.plus + d);
}

/** The mark a line is saved with. A count of 0 has no scanned piece left, so it is a hand change. */
function proofOf(line, isCount) {
  if (line.how === 'manual' || line.plus > 0) return 'manual';
  if (isCount && !(line.n > 0)) return 'manual';
  return line.how || 'scan';
}

/** The weaker proof wins: one typed code makes the whole entry typed. */
function worse(a, b) {
  const rank = { scan: 0, typed: 1, manual: 2 };
  return (rank[b] || 0) > (rank[a] || 0) ? b : a;
}

function statusIcon(it) {
  if (it.status === 'done') return h('span', { class: 'st st-done', title: 'Saved' }, icon('check'));
  if (it.status === 'error') return h('span', { class: 'st st-error', title: 'Not saved' }, icon('warn'));
  return h('span', { class: 'st st-wait', title: it.status === 'sending' ? 'Sending' : 'Waiting to send' }, icon('clock'));
}

export function field(label, control) {
  // A <label> around buttons would press the first button when the label text is tapped.
  const isInput = ['INPUT', 'SELECT', 'TEXTAREA'].includes(control.tagName);
  return h(isInput ? 'label' : 'div', { class: 'field' }, h('span', { class: 'field-label' }, label), control);
}

export function seg(values, current, onPick, labels) {
  return h('div', { class: 'seg', role: 'group' }, values.map((v, i) => h('button', {
    type: 'button', class: v === current ? 'on' : '', 'aria-pressed': v === current ? 'true' : 'false',
    onclick: (e) => { e.preventDefault(); onPick(v); },
  }, labels ? labels[i] : v)));
}
