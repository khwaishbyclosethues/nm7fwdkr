// Tailors: pieces given to each tailor to make, ticked off as they come back (Scan → "From tailor"),
// and the pre-order sizes with no piece in hand.
import { h, put, icon, toast, dialog, shopifyImg, designNo } from '../ui.js';
import { call, catalog } from '../api.js';
import { S, can, recall, remember } from '../state.js';
import { renderMake } from './find.js';
import { field } from './scan.js';

export function renderTailors(view) {
  const listBox = h('section', { class: 'card' });
  const giveBox = can('tailor:give') ? h('section', { class: 'card' }) : null;
  const makeBox = h('div');
  put(view, h('div', { class: 'two-col' }, h('div', null, giveBox, listBox), h('div', null, makeBox)));
  let data = recall('tailorList', null);

  async function load() {
    try {
      data = await call('tailorList', {});
      remember('tailorList', data);
      remember('tailorNames', data.tailors);
    } catch (e) {
      if (!data) { put(listBox, h('h2', null, 'With the tailors'), h('p', { class: 'error' }, e.message)); return; }
      toast(e.message, 'error');
    }
    draw();
  }

  function draw() {
    if (giveBox) drawGive();
    const byTailor = new Map();
    for (const r of data.open) {
      if (!byTailor.has(r.tailor)) byTailor.set(r.tailor, []);
      byTailor.get(r.tailor).push(r);
    }
    const mine = S.me.role === 'Tailor' ? String(S.me.name).trim().toLowerCase() : '';
    const names = [...byTailor.keys()].sort((a, b) => (a.toLowerCase() === mine ? -1 : b.toLowerCase() === mine ? 1 : a.localeCompare(b)));
    put(listBox,
      h('h2', null, 'With the tailors'),
      h('p', { class: 'help' }, 'When a finished piece comes back, scan it in Scan as "From tailor" (pick the tailor\'s name). It is ticked off here.'),
      names.length ? names.map((n) => h('div', { class: 'tailor-block' },
        h('h3', null, icon('needle'), ' ', n, ' ', h('span', { class: 'small muted' }, byTailor.get(n).reduce((t, r) => t + r.given - r.back, 0), ' to come')),
        byTailor.get(n).map(itemRow))) : h('p', { class: 'muted' }, 'Nothing with the tailors.'),
      data.done.length ? h('details', null, h('summary', null, 'Finished recently'), h('ul', { class: 'plain small' }, data.done.map((r) =>
        h('li', null, h('b', null, r.tailor), ' · ', r.item, ' · ', r.back, ' of ', r.given, ' back · ', r.status, ' ', String(r.updated).slice(0, 10))))) : null);
  }

  function itemRow(r) {
    const s = catalog.find(r.code);
    return h('div', { class: 'tailor-item' },
      s && s.image ? h('img', { src: shopifyImg(s.image, 100), alt: '' }) : h('div', { class: 'thumb-empty' }),
      h('div', { class: 'grow' },
        h('div', { class: 'ellipsis' }, s ? designNo(s.design.no) + ' ' : '', r.item),
        h('div', { class: 'small' }, h('span', { class: 'mono' }, r.code), ' · ', h('b', null, r.back), ' of ', r.given, ' back'),
        h('div', { class: 'small muted' }, 'Given ', String(r.givenOn).slice(0, 10), ' by ', String(r.givenBy).split('@')[0], r.note ? ' · ' + r.note : '')),
      can('tailor:give') ? h('button', { class: 'btn small ghost', onclick: () => close(r) }, 'Close') : null);
  }

  async function close(r) {
    const left = r.given - r.back;
    const ok = await dialog('Close this line?', h('p', null, r.tailor, ': ', r.item, '. ', left, ' piece(s) never came back. The line leaves the list; stock is not changed.'),
      [{ label: 'Close it', value: true, kind: 'danger' }, { label: 'Keep', value: false }]);
    if (!ok) return;
    try { data = await call('tailorClose', { id: r.id }); remember('tailorList', data); draw(); } catch (e) { toast(e.message, 'error'); }
  }

  function drawGive() {
    const st = { tailor: recall('giveTailor', ''), code: '', qty: 1, note: '' };
    const list = h('datalist', { id: 'give-tailors' }, data.tailors.map((n) => h('option', { value: n })));
    const codeIn = h('input', { class: 'input mono', placeholder: 'KH-0477-M (scan or type)', autocapitalize: 'characters', oninput: (e) => { st.code = e.target.value; show(); } });
    const what = h('div', { class: 'small muted' });
    function show() {
      const s = catalog.find(st.code);
      what.textContent = s ? designNo(s.design.no) + ' ' + s.design.title + ' · ' + [s.colour, s.size].filter(Boolean).join(' · ') : st.code ? 'No size has this code.' : '';
    }
    const btn = h('button', { class: 'btn primary', onclick: async () => {
      if (!st.tailor) { toast('Write the tailor\'s name.', 'error'); return; }
      if (!catalog.find(st.code)) { toast('Scan or type the size\'s code.', 'error'); return; }
      btn.disabled = true;
      try {
        data = await call('tailorGive', { tailor: st.tailor, code: catalog.find(st.code).code, qty: st.qty, note: st.note });
        remember('tailorList', data);
        remember('giveTailor', st.tailor);
        toast('Added to ' + st.tailor + '\'s list.', 'ok');
        draw();
      } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
    } }, icon('plus'), 'Add to the list');
    put(giveBox,
      h('h2', null, 'Give to a tailor'),
      h('p', { class: 'help' }, 'Write down what each tailor is making. Nothing changes in stock until the finished piece is scanned in.'),
      field('Tailor', h('input', { class: 'input', list: 'give-tailors', value: st.tailor, placeholder: 'Name', oninput: (e) => { st.tailor = e.target.value.trim(); } })), list,
      field('Size code', codeIn), what,
      h('div', { class: 'row gap' },
        field('Pieces', h('input', { class: 'input num-in', type: 'number', min: 1, max: 500, value: 1, oninput: (e) => { st.qty = Number(e.target.value) || 1; } })),
        h('div', { class: 'grow' }, field('Note (optional)', h('input', { class: 'input', placeholder: 'e.g. red lining', oninput: (e) => { st.note = e.target.value; } })))),
      btn);
    S.codeHandler = (code) => { code = catalog.codeOf(code); codeIn.value = code; st.code = code; show(); };
  }

  if (data) draw(); else put(listBox, h('h2', null, 'With the tailors'), h('p', { class: 'muted' }, 'Loading…'));
  load();
  renderMake(makeBox);
  return () => { S.codeHandler = null; };
}
