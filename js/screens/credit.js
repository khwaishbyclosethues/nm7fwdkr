// Credit notes: an amount a customer can spend on a later order, under a code they are sent on WhatsApp or
// Instagram. For now customers send the code when they order on WhatsApp or Instagram; staff find it here
// and record what was used. What is left stays on the same code until it is used up or runs out.
import { h, put, icon, toast, dialog, money, uuid, shopifyImg } from '../ui.js';
import { call, catalog } from '../api.js';
import { S, can, go, recall, remember } from '../state.js';
import { seg } from './scan.js';

const STATE_CLASS = { Open: 'badge-ready', Expired: 'badge-wait', Used: 'badge-off', Cancelled: 'badge-off' };
const STATE_NAME = { Open: 'Open', Expired: 'Ran out', Used: 'Used up', Cancelled: 'Cancelled' };
const FILTERS = { Open: 'Open', Soon: 'Running out', Expired: 'Ran out', Used: 'Used up', Cancelled: 'Cancelled', all: 'All' };
const MONTHS = [2, 3, 4, 6];
const SHOP = 'Khwaish By Closet Hues';

let lastData = null; // the list from the last visit, shown at once while a fresh one loads

/** "Website orders | Credit notes" at the top of both screens, for people who can open both. */
export function ordersSwitch(cur) {
  if (!(can('orders') && can('credit'))) return null;
  return h('div', { class: 'tabs-inline' },
    h('a', { href: '#orders', class: cur === 'orders' ? 'on' : '' }, 'Orders'),
    h('a', { href: '#credit', class: cur === 'credit' ? 'on' : '' }, 'Credit notes'));
}

/**
 * Looks up a credit note for a bill or a typed order: {text, balance} when it can be used, or {error}.
 */
export async function creditCheck(code) {
  const want = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^CN/, '');
  if (!want) return null;
  try {
    const r = await call('creditList', {});
    const c = r.notes.find((x) => x.code.replace(/^CN-/, '') === want);
    if (!c) return { error: 'No credit note has this code.' };
    if (c.state === 'Expired') return { error: c.code + ' ran out on ' + dayName(c.expires) + '. Extend it in Orders → Credit notes first.' };
    if (c.state !== 'Open') return { error: c.code + ' is ' + (c.state === 'Used' ? 'used up' : c.state.toLowerCase()) + '.' };
    return { code: c.code, balance: c.balance, text: c.code + ' · ' + money(c.balance) + ' left · valid till ' + dayName(c.expires) };
  } catch (e) {
    return { error: e.message };
  }
}

/** "2027-02-14" → "14 Feb 2027". */
export function dayName(day) {
  const m = String(day || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return day || '—';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** Same rule as the sheet: the 31st becomes the last day of a shorter month. */
export function addMonths(day, n) {
  const m = String(day).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  let y = +m[1];
  let mo = +m[2] - 1 + n;
  y += Math.floor(mo / 12);
  mo = ((mo % 12) + 12) % 12;
  const last = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  return y + '-' + String(mo + 1).padStart(2, '0') + '-' + String(Math.min(+m[3], last)).padStart(2, '0');
}

function daysBetween(a, b) {
  const p = (s) => { const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; };
  return Math.round((p(b) - p(a)) / 86400000);
}

/** The message the customer is sent. */
export function shareText(c) {
  const lines = ['Hi ' + c.name + ',', '', 'Here is your ' + SHOP + ' credit note.', '',
    'Code: ' + c.code,
    c.used > 0 ? 'Balance: ' + money(c.balance) + ' (of ' + money(c.amount) + ')' : 'Amount: ' + money(c.amount),
    'Valid till: ' + dayName(c.expires), '',
    'Use it on your next order: send us this code on WhatsApp or Instagram when you order.',
    'Anything you do not use stays on the same code until the date above.',
    '', 'Thank you,', SHOP];
  return lines.join('\n');
}

/** The reminder sent when a credit note is close to its date. */
export function reminderText(c) {
  const left = c.daysLeft === 0 ? 'today is the last day' : c.daysLeft === 1 ? '1 day is left' : c.daysLeft + ' days are left';
  return ['Hi ' + c.name + ',', '',
    'A reminder from ' + SHOP + ': your credit note ' + c.code + ' still has ' + money(c.balance) + ' on it.',
    'It is valid till ' + dayName(c.expires) + ' (' + left + ').', '',
    'Send us the code on WhatsApp or Instagram with your next order to use it.',
    '', 'Thank you,', SHOP].join('\n');
}

/** wa.me wants the number with its country code: Indian numbers are kept as 10 digits. */
function waLink(c, text) {
  const digits = String(c.phone || '').replace(/\D/g, '');
  const to = digits.length === 10 ? '91' + digits : digits;
  return 'https://wa.me/' + (to ? to : '') + '?text=' + encodeURIComponent(text || shareText(c));
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
    ta.remove();
    return ok;
  }
}

function stateBadge(c) {
  return h('span', { class: 'badge ' + (STATE_CLASS[c.state] || '') }, STATE_NAME[c.state] || c.state);
}

function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, hint ? h('span', { class: 'small muted' }, hint) : null);
}

function lastIsUse(c) {
  const money = c.history.filter((x) => !/ · Reminded · /.test(x));
  return / · Used ₹\d+ · /.test(money[money.length - 1] || '');
}

function errText(e) {
  if (e.offline) return 'No signal: nothing was saved. Try again when there is a signal.';
  if (e.retry) return 'STOCKSHELF is busy. Try again in a moment.';
  return e.message;
}

export function renderCredit(view, arg) {
  const st = { data: lastData, filter: recall('creditFilter', 'Open'), q: '', busy: false };
  const top = ordersSwitch('credit');
  const body = h('div');
  put(view, top, body);
  S.codeHandler = null;

  async function load() {
    try {
      st.data = lastData = await call('creditList', {});
    } catch (e) {
      if (st.data) { toast(errText(e), 'error'); return; }
      put(body, h('div', { class: 'card' }, h('p', { class: 'error' }, errText(e)), h('button', { class: 'btn', onclick: () => load() }, 'Try again')));
      return;
    }
    if (!st.busy && arg !== 'new') draw(true);
  }

  function find(code) { return st.data && st.data.notes.find((c) => c.code === code); }

  /** Saves a change; the answer is the whole list again with the changed note. */
  async function act(action, params, okText) {
    if (st.busy) return null;
    st.busy = true;
    try {
      const out = await call(action, params);
      st.data = lastData = out;
      if (okText) toast(okText, 'ok');
      return out.note;
    } catch (e) {
      toast(errText(e), 'error');
      return null;
    } finally {
      st.busy = false;
    }
  }

  function draw(fresh) {
    if (arg === 'new') { drawNew(); return; }
    if (!st.data) return;
    if (arg) {
      const c = find(arg);
      if (!c && !fresh) { put(body, h('p', { class: 'muted' }, 'Loading credit note…')); return; } // the saved list may be older than it
      if (!c) { toast('No credit note has the code ' + arg + '.', 'error'); go('credit'); return; }
      drawOne(c);
    } else drawList();
  }

  /* ---------------------------------------------------------------- the list */

  function drawList() {
    const d = st.data;
    const s = d.summary;
    const counts = { Open: 0, Soon: 0, Expired: 0, Used: 0, Cancelled: 0, all: d.notes.length };
    d.notes.forEach((c) => { counts[c.state] = (counts[c.state] || 0) + 1; if (c.soon) counts.Soon++; });
    const search = h('input', { class: 'input search', type: 'search', placeholder: 'Search code, name, phone or order', value: st.q,
      'aria-label': 'Search credit notes', autocomplete: 'off', oninput: (e) => { st.q = e.target.value; drawItems(); } });
    const list = h('div');
    function drawItems() {
      const q = st.q.trim().toLowerCase();
      const qCode = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const qPhone = q.replace(/\D/g, '');
      const shown = d.notes.filter((c) => {
        if (q) {
          return c.code.replace('-', '').includes(qCode) && qCode.length >= 2
            || c.name.toLowerCase().includes(q)
            || (qPhone.length >= 4 && c.phone.includes(qPhone))
            || c.order.toLowerCase().includes(q)
            || c.item.toLowerCase().includes(q);
        }
        return st.filter === 'all' || (st.filter === 'Soon' ? c.soon : c.state === st.filter);
      });
      if (!q && st.filter === 'Soon') shown.sort((a, b) => a.daysLeft - b.daysLeft);
      put(list, shown.length ? h('div', { class: 'order-list' }, shown.slice(0, 300).map(tile))
        : h('div', { class: 'card empty' }, icon('tag', 'big'), h('p', null, q ? 'No credit note matches.' : 'Nothing here.')));
    }
    put(body,
      h('section', { class: 'card' },
        h('div', { class: 'row between wrap' }, h('h2', null, 'Credit notes'),
          h('a', { class: 'btn primary', href: '#credit/new' }, icon('plus'), 'New credit note')),
        h('p', { class: 'help' }, 'Give a customer an amount for their next order. STOCKSHELF makes a code to send them. ',
          'When they order on WhatsApp or Instagram with the code, find it here and write what was used: the rest stays on the same code.')),
      h('div', { class: 'tiles' },
        h('div', { class: 'tile' }, h('div', { class: 'tile-label' }, 'Open'), h('div', { class: 'tile-value' }, money(s.openAmount)),
          h('div', { class: 'small muted' }, s.open, s.open === 1 ? ' credit note' : ' credit notes')),
        h('div', { class: 'tile' }, h('div', { class: 'tile-label' }, 'Ran out'), h('div', { class: 'tile-value' }, money(s.expiredAmount)),
          h('div', { class: 'small muted' }, s.expired, ' · can be extended')),
        h('div', { class: 'tile' }, h('div', { class: 'tile-label' }, 'Given this month'), h('div', { class: 'tile-value' }, money(s.issuedMonth))),
        h('div', { class: 'tile' }, h('div', { class: 'tile-label' }, 'Used this month'), h('div', { class: 'tile-value' }, money(s.usedMonth)))),
      s.soon && st.filter !== 'Soon' ? h('button', { class: 'card soon-banner', onclick: () => { st.filter = 'Soon'; remember('creditFilter', 'Soon'); st.q = ''; drawList(); } },
        icon('clock'), h('span', { class: 'grow' }, h('b', null, s.soon, s.soon === 1 ? ' credit note runs out' : ' credit notes run out', ' in the next ', s.soonDays, ' days'),
          ' (', money(s.soonAmount), '). Remind the customers.'), icon('back', 'flip')) : null,
      st.filter === 'Soon' ? h('p', { class: 'help' }, 'Open credit notes with ', s.soonDays, ' days or fewer left, the closest first. Open one to send a reminder on WhatsApp.') : null,
      search,
      h('div', { class: 'chips' }, Object.keys(FILTERS).map((k) => h('button', {
        class: 'chip' + (st.filter === k ? ' on' : ''),
        onclick: () => { st.filter = k; remember('creditFilter', k); st.q = ''; drawList(); },
      }, FILTERS[k], ' ', h('b', null, counts[k] || 0)))),
      h('div', { class: 'gap-top' }, list));
    drawItems();
  }

  function tile(c) {
    const left = daysBetween(st.data.today, c.expires);
    return h('a', { class: 'card order-tile credit-tile', href: '#credit/' + c.code },
      h('div', { class: 'row between' }, h('b', { class: 'order-name' }, c.code), stateBadge(c)),
      h('div', null, h('b', null, c.name), c.phone ? h('span', { class: 'small muted' }, ' · ', c.phone) : null),
      h('div', { class: 'row between' },
        h('span', { class: 'credit-amt' }, money(c.balance), c.used > 0 ? h('span', { class: 'small muted' }, ' left of ', money(c.amount)) : null),
        c.state === 'Open' ? h('span', { class: 'small ' + (left <= 14 ? 'warnc' : 'muted') }, left <= 14 ? (left === 0 ? 'Last day today' : left + (left === 1 ? ' day left' : ' days left')) : 'till ' + dayName(c.expires))
          : c.state === 'Expired' ? h('span', { class: 'small error' }, 'ran out ', dayName(c.expires)) : null),
      c.item || c.order ? h('div', { class: 'small muted ellipsis' }, [c.order, c.item].filter(Boolean).join(' · ')) : null,
      c.reminded && c.state === 'Open' ? h('div', { class: 'small ok' }, icon('check'), ' Reminded ', dayName(c.reminded)) : null);
  }

  /* ---------------------------------------------------------------- one credit note */

  function drawOne(c) {
    const left = daysBetween(st.data.today, c.expires);
    const msg = shareText(c);
    const canShare = c.state === 'Open';
    const s = c.article ? catalog.find(c.article) : null;
    const actions = h('div', { class: 'row gap wrap' },
      c.state === 'Open' ? h('button', { class: 'btn primary', onclick: () => useDialog(c) }, 'Use on an order') : null,
      c.state === 'Open' || c.state === 'Expired' ? h('button', { class: 'btn', onclick: () => extendDialog(c) }, icon('clock'), 'Extend') : null,
      lastIsUse(c) ? h('button', { class: 'btn', onclick: () => undoUse(c) }, icon('undo'), 'Undo last use') : null,
      h('button', { class: 'btn ghost', onclick: () => editDialog(c) }, 'Change details'),
      can('credit:cancel') && c.state !== 'Cancelled' ? h('button', { class: 'btn ghost danger-text', onclick: () => cancelDialog(c) }, 'Cancel credit note') : null);

    put(body,
      h('a', { href: '#credit', class: 'back' }, icon('back'), 'All credit notes'),
      h('div', { class: 'two-col' },
        h('div', null,
          h('section', { class: 'card' },
            h('div', { class: 'row between' }, h('h2', { class: 'order-name big' }, c.code), stateBadge(c)),
            h('div', { class: 'credit-big' }, money(c.balance), c.used > 0 ? h('span', { class: 'small muted' }, ' left of ', money(c.amount)) : null),
            h('div', { class: c.state === 'Expired' ? 'error' : c.state === 'Open' && left <= 14 ? 'warnc' : '' },
              c.state === 'Expired' ? 'Ran out on ' : 'Valid till ', h('b', null, dayName(c.expires)),
              c.state === 'Open' ? h('span', { class: 'small muted' }, ' · ', left === 0 ? 'last day today' : left + (left === 1 ? ' day left' : ' days left')) : null),
            c.state === 'Expired' ? h('p', { class: 'small' }, 'It can still be used after you extend it.') : null,
            h('div', { class: 'gap-top' }, actions)),
          c.soon ? remindCard(c) : null,
          canShare ? h('section', { class: 'card' },
            h('h3', null, 'Send to the customer'),
            h('pre', { class: 'share-msg' }, msg),
            h('div', { class: 'row gap wrap' },
              h('a', { class: 'btn primary', href: waLink(c), target: '_blank', rel: 'noopener noreferrer' }, 'WhatsApp'),
              h('button', { class: 'btn', onclick: async () => toast(await copyText(msg) ? 'Message copied. Paste it in WhatsApp or Instagram.' : 'Could not copy. Select the message and copy it.', 'ok') }, 'Copy message'),
              navigator.share ? h('button', { class: 'btn', onclick: () => navigator.share({ text: msg }).catch(() => {}) }, 'Share…') : null),
            h('p', { class: 'small muted' }, c.phone ? 'WhatsApp opens a chat with ' + c.phone + '.' : 'No phone saved: WhatsApp asks whom to send it to.',
              ' For Instagram, copy the message and paste it in their chat.')) : null),
        h('div', null,
          h('section', { class: 'card' },
            h('h3', null, 'Details'),
            h('dl', { class: 'facts' },
              fact('Customer', c.name),
              fact('Phone', c.phone || '—'),
              fact('Order', c.order || '—'),
              fact('Article', s ? h('span', { class: 'row gap' }, s.image ? h('img', { class: 'thumb', src: shopifyImg(s.image, 80), alt: '' }) : null,
                h('span', null, c.item, h('br'), h('span', { class: 'mono small' }, c.article))) : c.item || '—'),
              fact('Reason', c.reason),
              fact('Amount', money(c.amount) + (c.used > 0 ? ' · ' + money(c.used) + ' used' : '')),
              fact('Valid for', c.months + (c.months === 1 ? ' month' : ' months') + ' from ' + dayName(c.created.slice(0, 10))),
              c.note ? fact('Note', c.note) : null,
              fact('Made by', c.by))),
          h('section', { class: 'card' },
            h('h3', null, 'History'),
            h('ol', { class: 'credit-history' }, c.history.slice().reverse().map(histLine))))));
  }

  /** A reminder message for a note close to its date; sending it is noted in the history. */
  function remindCard(c) {
    const text = reminderText(c);
    const noted = (how) => act('creditRemind', { code: c.code, how }).then((n) => { if (n) drawOne(n); });
    return h('section', { class: 'card remind-card' },
      h('h3', null, icon('clock'), ' Remind the customer'),
      h('p', { class: 'small' }, c.daysLeft === 0 ? 'Today is the last day.' : c.daysLeft + (c.daysLeft === 1 ? ' day is left.' : ' days are left.'),
        c.reminded ? h('span', { class: 'muted' }, ' Last reminded on ', dayName(c.reminded), '.') : h('span', { class: 'muted' }, ' Not reminded yet.')),
      h('pre', { class: 'share-msg' }, text),
      h('div', { class: 'row gap wrap' },
        h('a', { class: 'btn primary', href: waLink(c, text), target: '_blank', rel: 'noopener noreferrer', onclick: () => { noted('WhatsApp'); } }, 'Send reminder on WhatsApp'),
        h('button', { class: 'btn', onclick: async () => {
          if (await copyText(text)) { toast('Reminder copied. Paste it in WhatsApp or Instagram.', 'ok'); noted('Copied'); } else toast('Could not copy. Select the message and copy it.', 'error');
        } }, 'Copy reminder')));
  }

  function fact(label, value) {
    return [h('dt', null, label), h('dd', null, value)];
  }

  function histLine(line) {
    const parts = line.split(' · ');
    const when = parts.shift();
    const who = parts.length > 1 ? parts.pop() : '';
    const what = parts.join(' · ').replace(/₹(\d+)/g, (m, n) => money(Number(n))).replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (m, d) => dayName(d));
    return h('li', null, h('span', { class: 'small muted' }, when, who ? ' · ' + who.split('@')[0] : ''), h('div', null, what));
  }

  async function useDialog(c) {
    const amt = h('input', { class: 'input big-num', type: 'number', inputmode: 'numeric', min: 1, max: c.balance, value: c.balance, 'aria-label': 'Amount used' });
    const forWhat = h('input', { class: 'input', placeholder: 'e.g. KH#6101 or WhatsApp order 14 Dec', value: '', 'aria-label': 'Used for' });
    const clientId = uuid();
    const ok = await dialog('Use ' + c.code, h('div', null,
      h('p', null, money(c.balance), ' is left. Write how much this order uses.'),
      field('Amount used (₹)', amt),
      field('For which order', forWhat, 'The order number, or who took the order and when.')),
    [{ label: 'Save', kind: 'primary', value: () => ({ amount: amt.value, forWhat: forWhat.value }) }, { label: 'Cancel', value: null }]);
    if (!ok) return;
    const n = await act('creditUse', { code: c.code, amount: ok.amount, forWhat: ok.forWhat, clientId },
      'Saved. ' + (Number(ok.amount) >= c.balance ? c.code + ' is used up.' : money(c.balance - Number(ok.amount)) + ' left on ' + c.code + '.'));
    if (n) drawOne(n);
  }

  async function undoUse(c) {
    const money = c.history.filter((x) => !/ · Reminded · /.test(x));
    const last = money[money.length - 1] || '';
    const sure = await dialog('Undo the last use?', h('div', null, h('p', null, 'This puts the amount back on ', h('b', null, c.code), ':'),
      h('p', { class: 'small' }, last.split(' · ').slice(1, -1).join(' · '))),
    [{ label: 'Undo it', kind: 'primary', value: true }, { label: 'Keep it', value: false }]);
    if (!sure) return;
    const n = await act('creditUndoUse', { code: c.code }, 'Undone. The amount is back on ' + c.code + '.');
    if (n) drawOne(n);
  }

  async function extendDialog(c) {
    const from = c.expires && c.expires >= st.data.today ? c.expires : st.data.today;
    const pick = { months: 0 };
    const other = h('input', { class: 'input num-in', type: 'number', inputmode: 'numeric', min: 1, max: 36, placeholder: '—', 'aria-label': 'Other number of months' });
    const preview = h('p', { class: 'small muted' }, 'Choose how many months to add.');
    const segBox = h('span');
    function redraw() {
      put(segBox, seg([1, 2, 3, 6], pick.months, (v) => { pick.months = v; other.value = ''; redraw(); }, ['1 month', '2', '3', '6']));
      const n = pick.months || Number(other.value) || 0;
      put(preview, n ? ['New date: ', h('b', null, dayName(addMonths(from, n)))] : 'Choose how many months to add.');
    }
    other.addEventListener('input', () => { pick.months = 0; redraw(); });
    redraw();
    const ok = await dialog('Extend ' + c.code, h('div', null,
      h('p', null, c.state === 'Expired' ? 'It ran out on ' + dayName(c.expires) + '. The months are counted from today.'
        : 'Valid till ' + dayName(c.expires) + '. The months are added to that date.'),
      h('div', { class: 'row gap wrap' }, segBox, h('span', { class: 'small muted' }, 'or'), other, h('span', { class: 'small muted' }, 'months')),
      preview),
    [{ label: 'Extend', kind: 'primary', value: () => pick.months || Number(other.value) || -1 }, { label: 'Cancel', value: null }]);
    if (!ok) return;
    if (ok === -1) { toast('Choose how many months to add.', 'error'); return; }
    const n = await act('creditExtend', { code: c.code, months: ok }, c.code + ' extended.');
    if (n) drawOne(n);
  }

  async function editDialog(c) {
    const f = {
      name: h('input', { class: 'input', value: c.name, maxlength: 80, 'aria-label': 'Customer name' }),
      phone: h('input', { class: 'input', type: 'tel', inputmode: 'tel', value: c.phone, 'aria-label': 'Phone' }),
      order: h('input', { class: 'input', value: c.order, maxlength: 40, 'aria-label': 'Order' }),
      reason: h('input', { class: 'input', value: c.reason, maxlength: 200, 'aria-label': 'Reason' }),
      note: h('textarea', { class: 'input', rows: 2, maxlength: 300, 'aria-label': 'Note' }),
    };
    f.note.value = c.note;
    const ok = await dialog('Change ' + c.code, h('div', null,
      field('Customer name', f.name), field('Phone (WhatsApp)', f.phone), field('Order', f.order), field('Reason', f.reason), field('Note', f.note),
      h('p', { class: 'small muted' }, 'The amount can\'t be changed. If it is wrong, an Admin or Editor cancels this one and you make a new one.')),
    [{ label: 'Save', kind: 'primary', value: () => Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])) }, { label: 'Cancel', value: null }]);
    if (!ok) return;
    const n = await act('creditEdit', Object.assign({ code: c.code }, ok), 'Saved.');
    if (n) drawOne(n);
  }

  async function cancelDialog(c) {
    const why = h('input', { class: 'input', placeholder: 'e.g. made by mistake, customer took a refund', maxlength: 200, 'aria-label': 'Why' });
    const ok = await dialog('Cancel ' + c.code + '?', h('div', null,
      h('p', null, 'The customer can no longer use it. ', money(c.balance), ' is left on it. This can\'t be undone.'),
      field('Why', why)),
    [{ label: 'Cancel credit note', kind: 'danger', value: () => why.value || ' ' }, { label: 'Keep it', value: null }]);
    if (!ok) return;
    const n = await act('creditCancel', { code: c.code, why: ok.trim() }, c.code + ' cancelled.');
    if (n) drawOne(n);
  }

  /* ---------------------------------------------------------------- a new credit note */

  function drawNew() {
    const clientId = uuid(); // the same id however often Save is pressed, so one credit note is made
    const f = {
      name: h('input', { class: 'input', maxlength: 80, autocomplete: 'off', 'aria-label': 'Customer name' }),
      phone: h('input', { class: 'input', type: 'tel', inputmode: 'tel', autocomplete: 'off', placeholder: '10-digit mobile', 'aria-label': 'Phone' }),
      order: h('input', { class: 'input', maxlength: 40, autocomplete: 'off', placeholder: 'e.g. KH#6071', 'aria-label': 'Order' }),
      article: h('input', { class: 'input mono', maxlength: 120, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false',
        placeholder: 'Scan or type the code, or write what it was', 'aria-label': 'Article' }),
      reason: h('input', { class: 'input', maxlength: 200, autocomplete: 'off', placeholder: 'e.g. returned, size problem, defect', 'aria-label': 'Reason' }),
      amount: h('input', { class: 'input big-num', type: 'number', inputmode: 'numeric', min: 1, 'aria-label': 'Amount' }),
      note: h('textarea', { class: 'input', rows: 2, maxlength: 300, 'aria-label': 'Note' }),
    };
    const pick = { months: recall('creditMonths', 0) };
    const other = h('input', { class: 'input num-in', type: 'number', inputmode: 'numeric', min: 1, max: 36, placeholder: '—', 'aria-label': 'Other number of months' });
    if (pick.months && !MONTHS.includes(pick.months)) { other.value = pick.months; pick.months = 0; }
    const segBox = h('span');
    const till = h('p', { class: 'small' });
    const today = (st.data && st.data.today) || new Date().toISOString().slice(0, 10);
    function months() { return pick.months || Math.floor(Number(other.value)) || 0; }
    function redraw() {
      put(segBox, seg(MONTHS, pick.months, (v) => { pick.months = v; other.value = ''; redraw(); }, MONTHS.map((m) => m + ' months')));
      const n = months();
      put(till, n >= 1 && n <= 36 ? ['Valid till ', h('b', null, dayName(addMonths(today, n)))] : h('span', { class: 'muted' }, 'Choose how long it is valid.'));
    }
    other.addEventListener('input', () => { pick.months = 0; redraw(); });
    redraw();

    const found = h('div', { class: 'small' });
    function showArticle() {
      const s = catalog.find(f.article.value);
      put(found, s ? h('div', { class: 'row gap' }, s.image ? h('img', { class: 'thumb', src: shopifyImg(s.image, 80), alt: '' }) : null,
        h('span', { class: 'ok' }, icon('check'), ' ', s.design ? s.design.title : '', ' · ', s.size || '', s.colour ? ' · ' + s.colour : ''))
        : f.article.value.trim() ? h('span', { class: 'muted' }, 'Not a code: it is saved as written.') : null);
    }
    f.article.addEventListener('input', showArticle);
    // A barcode gun on this screen fills in the article.
    S.codeHandler = (code) => { f.article.value = String(code).trim().toUpperCase(); showArticle(); };

    const err = h('p', { class: 'error', role: 'alert' });
    const save = h('button', { class: 'btn primary', type: 'submit' }, 'Make credit note');
    async function submit(e) {
      e.preventDefault();
      const n = months();
      const problems = [];
      if (!f.name.value.trim()) problems.push('the customer\'s name');
      if (!(Number(f.amount.value) >= 1)) problems.push('the amount');
      if (!f.reason.value.trim()) problems.push('the reason');
      if (!(n >= 1 && n <= 36)) problems.push('how long it is valid (1 to 36 months)');
      if (problems.length) { err.textContent = 'Write ' + problems.join(', ') + '.'; return; }
      err.textContent = '';
      save.disabled = true;
      remember('creditMonths', n);
      const c = await act('creditCreate', {
        clientId, name: f.name.value, phone: f.phone.value, order: f.order.value, article: f.article.value, reason: f.reason.value,
        amount: f.amount.value, months: n, note: f.note.value,
      }, 'Credit note made. Send the code to the customer.');
      save.disabled = false;
      if (c) go('credit/' + c.code);
    }

    put(body,
      h('a', { href: '#credit', class: 'back' }, icon('back'), 'All credit notes'),
      h('form', { class: 'card credit-form', onsubmit: submit, novalidate: true },
        h('h2', null, 'New credit note'),
        h('p', { class: 'help' }, 'A code is made for it. You can send it to the customer on the next screen.'),
        h('div', { class: 'form-grid' },
          field('Customer name *', f.name),
          field('Phone (WhatsApp)', f.phone, 'To open WhatsApp with the message ready.'),
          field('Order', f.order, 'The order the credit is for.'),
          h('div', null, field('Article', f.article), found),
          field('Reason *', f.reason),
          field('Amount (₹) *', f.amount)),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Valid for *'),
          h('div', { class: 'row gap wrap' }, segBox, h('span', { class: 'small muted' }, 'or'), other, h('span', { class: 'small muted' }, 'months')),
          till),
        field('Note', f.note, 'Anything else, for staff only.'),
        err,
        h('div', { class: 'row gap' }, save, h('a', { class: 'btn ghost', href: '#credit' }, 'Cancel'))));
    f.name.focus();
  }

  if (arg === 'new') drawNew();
  else if (st.data) draw();
  else put(body, h('p', { class: 'muted' }, 'Loading credit notes…'));
  load();
  return () => { S.codeHandler = null; };
}
