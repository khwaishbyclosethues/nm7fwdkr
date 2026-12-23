// Add an article by hand: pieces that are not on the website. They get the next KH design number, their stickers
// print as usual, and the website is never changed for them.
import { h, put, icon, toast, uuid, designNo, shopifyImg } from '../ui.js';
import { catalog, call } from '../api.js';
import { S, go } from '../state.js';
import { seg, field } from './scan.js';

const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL', '5XL', 'Free size'];
// Characters of the small picture kept in the sheet (a cell holds 50,000). It travels to every phone with the product
// list, so it is kept small: about 22 KB.
const PHOTO_MAX = 30000;

/** The form. d: a design added by hand to change, or null for a new one. */
export function renderArticleForm(view, d, onCancel) {
  const first = d ? d.sizes[0] || {} : {};
  const have = new Set(d ? d.sizes.map((s) => String(s.size).toUpperCase()) : []);
  const st = {
    title: d ? d.title : '', colour: first.colour || '', type: d ? d.type || 'Ready to ship' : 'Ready to ship',
    price: first.price || '', mrp: first.compareAt || '', place: S.me.locations[0],
    photo: undefined, // undefined: keep the photo there is; '' none; else the new picture or link
    sizes: new Map(), // size -> pieces
  };
  const saving = { busy: false };

  const title = h('input', { class: 'input', maxlength: 120, value: st.title, placeholder: 'For example Kesar handblock kurta', oninput: (e) => { st.title = e.target.value; } });
  const colour = h('input', { class: 'input', maxlength: 40, value: st.colour, placeholder: 'For example Mustard', oninput: (e) => { st.colour = e.target.value; } });
  const price = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 1, max: 500000, value: st.price, placeholder: '₹', oninput: (e) => { st.price = e.target.value; } });
  const mrp = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 1, max: 500000, value: st.mrp, placeholder: '₹ (leave empty if none)', oninput: (e) => { st.mrp = e.target.value; } });
  const typeBox = h('div');
  const placeBox = h('div');
  const sizeBox = h('div');
  const photoBox = h('div');
  const err = h('p', { class: 'error', role: 'alert' });

  function drawType() { put(typeBox, seg(['Ready to ship', 'Pre-order'], st.type, (v) => { st.type = v; drawType(); })); }
  function drawPlace() { put(placeBox, seg(S.me.locations, st.place, (v) => { st.place = v; drawPlace(); })); }

  // Sizes: tap to pick, then write how many pieces there are.
  const other = h('input', { class: 'input', maxlength: 12, placeholder: 'Other size', 'aria-label': 'Other size' });
  function drawSizes() {
    const list = [...new Set([...SIZES, ...st.sizes.keys()])];
    put(sizeBox,
      d && have.size ? h('p', { class: 'small muted' }, 'Already there: ', [...have].join(', '), '. To add pieces of these, scan them in with Received.') : null,
      h('div', { class: 'size-qty' }, list.filter((z) => !have.has(z.toUpperCase().replace(/\s+/g, ''))).map((z) => {
        const on = st.sizes.has(z);
        const qty = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 0, max: 5000, value: on ? st.sizes.get(z) : '',
          'aria-label': 'Pieces of ' + z, placeholder: 'pcs', disabled: !on,
          oninput: (e) => { st.sizes.set(z, e.target.value); } });
        return h('label', { class: on ? 'on' : '' },
          h('input', { type: 'checkbox', checked: on, onchange: (e) => {
            if (e.target.checked) st.sizes.set(z, st.sizes.get(z) || 1); else st.sizes.delete(z);
            drawSizes();
          } }),
          h('span', { class: 'size-pill' }, z), qty);
      })),
      h('div', { class: 'row gap' }, other, h('button', { class: 'btn small', type: 'button', onclick: () => {
        const z = other.value.trim().toUpperCase();
        if (!/^[A-Z0-9 ]{1,10}$/.test(z)) { toast('Write a size such as 28, 30 or 6XL.', 'error'); return; }
        st.sizes.set(z, 1); other.value = ''; drawSizes();
      } }, icon('plus'), 'Add size')));
  }

  // Photo: from the phone's gallery (made small and kept in the sheet), or a link (a Google Drive link works).
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try { st.photo = await smallPhoto(f); drawPhoto(); } catch (x) { toast(x.message, 'error'); }
  } });
  const link = h('input', { class: 'input', type: 'url', inputmode: 'url', maxlength: 1000, placeholder: 'https://… or a Google Drive link',
    onchange: (e) => { const v = e.target.value.trim(); if (v) { st.photo = v; drawPhoto(); } } });
  function shownPhoto() {
    if (st.photo === undefined) return d ? d.image : '';
    return st.photo;
  }
  function drawPhoto() {
    const src = shownPhoto();
    const pv = h('div', { class: 'preview' });
    if (src) {
      const img = h('img', { src: previewSrc(src), alt: 'Photo', style: 'width:100%;height:100%;object-fit:cover;border-radius:10px',
        onerror: () => { put(pv, h('span', { class: 'small' }, 'This link shows no picture')); } });
      put(pv, img);
    } else put(pv, icon('tag'));
    put(photoBox, h('div', { class: 'photo-pick' }, pv, h('div', { class: 'grow' },
      h('div', { class: 'row gap wrap' },
        h('button', { class: 'btn', type: 'button', onclick: () => file.click() }, icon('plus'), 'Choose from gallery'),
        src ? h('button', { class: 'btn small', type: 'button', onclick: () => { st.photo = ''; link.value = ''; drawPhoto(); } }, 'Remove photo') : null),
      field('Or paste a photo link', link),
      h('p', { class: 'help' }, 'A Google Drive photo must be shared as "Anyone with the link". A photo from the gallery is made small and kept in your sheet.')), file));
  }

  async function save() {
    if (saving.busy) return;
    err.textContent = '';
    const sizes = [...st.sizes.entries()].map(([size, qty]) => ({ size, qty: Number(qty) || 0 }));
    if (!st.title.trim()) { err.textContent = 'Write the name of the article.'; title.focus(); return; }
    if (!(Number(st.price) > 0)) { err.textContent = 'Write the price in rupees.'; price.focus(); return; }
    if (!d && !sizes.length) { err.textContent = 'Pick at least one size.'; return; }
    const p = { title: st.title.trim(), colour: st.colour.trim(), type: st.type, price: Number(st.price), mrp: st.mrp === '' ? '' : Number(st.mrp),
      place: st.place, sizes, clientId: uuid() };
    if (st.photo !== undefined) p.photo = st.photo;
    if (d) p.productId = d.productId;
    saving.busy = true;
    btn.disabled = true;
    try {
      const res = await call('articleSave', p);
      await catalog.refresh().catch(() => {});
      toast((d ? 'Saved. ' : designNo(res.designNo) + ' added. ') + (res.codes.length ? 'Print its stickers here.' : ''), 'ok');
      // A change is made from the design's own page: draw it again (going to the same address does nothing).
      if (d && onCancel && location.hash === '#find/' + res.productId) onCancel(); else go('find/' + res.productId);
    } catch (e) {
      err.textContent = e.message;
      saving.busy = false;
      btn.disabled = false;
    }
  }
  const btn = h('button', { class: 'btn primary big', type: 'button', onclick: save }, icon('check'), d ? 'Save changes' : 'Add the article');

  drawType(); drawPlace(); drawSizes(); drawPhoto();
  put(view,
    h('a', { href: d ? '#find/' + d.productId : '#find', class: 'back', onclick: (e) => { if (onCancel) { e.preventDefault(); onCancel(); } } }, icon('back'), d ? 'Back to the design' : 'All designs'),
    h('section', { class: 'card article-form' },
      h('h2', null, d ? 'Change ' + designNo(d.no) : 'Add an article by hand'),
      h('p', { class: 'help' }, d ? 'Name, colour, price and photo change for every size. New sizes can be added.'
        : 'For pieces that are not on the website. They get the next KH number, their stickers print as usual, and Shopify is never changed for them.'),
      field('Name', title),
      h('div', { class: 'two' }, field('Colour', colour), field('Type', typeBox)),
      h('div', { class: 'two' }, field('Price (₹)', price), field('MRP (₹), if higher than the price', mrp)),
      h('h3', null, 'Photo'), photoBox,
      h('h3', null, d ? 'New sizes' : 'Sizes and pieces in hand'), sizeBox,
      field('Where the pieces are', placeBox),
      err, btn));
  title.focus();
}

/** A Drive link shows as its picture; others as they are. */
function previewSrc(src) {
  const m = String(src).match(/^https:\/\/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([A-Za-z0-9_-]{10,200})/);
  return m ? 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w800' : shopifyImg(src, 300);
}

/** Makes a gallery photo small enough to keep in one sheet cell: JPEG, at most 400 px, under 30,000 characters. */
async function smallPhoto(f) {
  if (!/^image\//.test(f.type || 'image/')) throw new Error('Choose a photo.');
  const url = URL.createObjectURL(f);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('This photo cannot be opened here. Choose another, or paste a link.'));
      i.src = url;
    });
    let side = 400;
    for (let round = 0; round < 6; round++) {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      for (const q of [0.8, 0.7, 0.6, 0.5, 0.4]) {
        const out = c.toDataURL('image/jpeg', q);
        if (out.length <= PHOTO_MAX) return out;
      }
      side = Math.round(side * 0.8);
    }
    throw new Error('This photo is too big. Choose another, or paste a link.');
  } finally { URL.revokeObjectURL(url); }
}

