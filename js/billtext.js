// Reads customer details pasted from WhatsApp, a note or a sheet, for shipping bills.
// One customer after another, with an empty line between them: the name first, then the address with its
// pincode, then the phone number. Lines such as "cod 2599", "prepaid", "24 SP", "Amount: 2599", "Order #6069" and an
// India Post number ("barcode EZ123456789IN") belong to the customer they are with. A customer with no cod line is
// Prepaid, unless the paste says the payment is pending. Nothing here is sent anywhere or kept.

const PHONE_LABEL = /^(?:alt(?:ernate)?\s*)?(?:mob(?:ile)?|mo|ph(?:one)?|tel|cell|contact|whats\s?app|wa|no|number)\b\.?(?:\s*(?:no|number|num)\b\.?)?\s*[:\-–]*\s*/i;
const PIN_LABEL = /^(?:pin\s*code|pincode|pin|postal\s*code|zip(?:\s*code)?)\b\.?\s*[:\-–]?\s*/i;
const NAME_LABEL = /^(?:name|customer(?:\s*name)?)\s*[:\-–]\s*/i;
const ADDR_LABEL = /^(?:address|addr|add)\b\.?\s*[:\-–]\s*/i;
const EMAIL_LABEL = /^e-?mail(?:\s*id)?\b\s*[:\-–]?\s*/i;
const EZ = /\b([A-Z]{2})\s?(\d{9})\s?IN\b/i; // India Post: EZ123456789IN, also written EZ 123456789 IN
const ezOf = (m) => (m[1] + m[2] + 'IN').toUpperCase();
const EZ_LABEL = /^(?:barcode|bar\s*code|tracking|trk|track|article|awb|consignment|ip|india\s*post|speed\s*post|no\.?|number|id|[\s:#\-–.])*$/i;
const SP24 = /^(?:24\s*sp|sp\s*24|speed\s*post\s*24(?:\s*h(?:ou)?rs?)?)$/i;
const PENDING = /^(?:payment\s+)?pending\b/i;
const PAY_LABEL = /^(?:mode\s+of\s+payment|payment\s*(?:mode|type|method)?|pay(?:ment)?\s*mode|pay)\b\s*[:\-–]*\s*/i;
// "Amount: 2599", "Amt - ₹2,599/-", "Total Rs 2599", "To collect 2599", "₹2599/-": the COD amount when the bill is COD.
const AMOUNT = /^(?:(?:total|amount|amt|price|bill|to\s+collect|collect(?:ion)?)(?:\s*(?:amount|amt))?\s*[:\-–=]*\s*(?:rs\.?|inr|₹)?|rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)\s*(?:\/-|rs\.?|₹)?\s*$/i;
const ORDER = /^order\s*(?:no\.?|number|id)?\s*[:\-–]*\s*([A-Z]{0,4}\s*#?\s*\d{2,8})$/i;
// A line WhatsApp adds when several messages are copied: "[18/12/26, 10:15 am] Name: " or "18/12/26, 10:15 am - Name: ".
const WA_PREFIX = /^\u200e?\[?\d{1,2}[\/.\-]\d{1,2}(?:[\/.\-]\d{2,4})?,?\s+\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s*[ap]\.?\s?m\.?)?\]?\s*(?:[-–]\s*)?[^:\n]{1,40}?:\s+/i;

/** A line that is only a phone number (or two), with or without "Mob:" in front. */
export function isPhone(line) {
  const v = String(line || '').trim().replace(PHONE_LABEL, '');
  if (!v || !/^[\d\s+\-().\/,]+$/.test(v)) return false;
  return v.split(/[\/,]/).some((x) => { const d = x.replace(/\D/g, ''); return d.length >= 10 && d.length <= 13; });
}

/** "cod 2599", "COD ₹2,599", "COD 3900/-", "2599 cod", "Payment: COD 2599" or "prepaid". */
export function payOf(line) {
  const v = String(line || '').trim();
  const m = v.match(/^(?:cod|c\.o\.d\.?|cash\s+on\s+delivery)(?![a-z])[\s:=\-–]*(?:(?:amount|amt|rs\.?|inr|₹)[\s:=\-–.]*)*([\d,]+(?:\.\d+)?)?/i);
  if (m) return { pay: 'COD', amount: m[1] ? m[1].replace(/,/g, '') : '' };
  const after = v.match(/^(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d+)?)\s*(?:\/-|rs\.?|₹)?\s*[-–(]?\s*(?:cod|c\.o\.d\.?|cash\s+on\s+delivery)\)?$/i);
  if (after) return { pay: 'COD', amount: after[1].replace(/,/g, '') };
  if (/^(?:pre-?paid|paid|payment\s+(?:done|received)|online\s+paid)\b/i.test(v)) return { pay: 'Prepaid', amount: '' };
  const bare = v.replace(PAY_LABEL, '');
  return bare !== v && bare && !PENDING.test(bare) ? payOf(bare) : null;
}

/** One pasted line, tidied: spaces closed up, emoji, bullets and quote marks taken off both ends
 * ("📍 ", "📞 ", "• ", "✅"); "+91…", "#12", "₹2599" and "2599/-" keep their signs. */
function clean(raw) {
  return String(raw).replace(WA_PREFIX, '').replace(/\s+/g, ' ').trim()
    .replace(/^[^\p{L}\p{N}+#(₹]+/u, '').replace(/[^\p{L}\p{N})\/.\-]+$/u, '').trim();
}

function amountOf(v) {
  const m = v.match(AMOUNT);
  return m ? m[1].replace(/,/g, '') : '';
}

function isEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v.replace(EMAIL_LABEL, '').trim());
}

/** A line that still belongs to the customer above it: a payment, an India Post number, an email, a phone. */
function isExtra(line) {
  const v = String(line || '').trim();
  return isPhone(v) || !!payOf(v) || PENDING.test(v) || PENDING.test(v.replace(PAY_LABEL, '')) || SP24.test(v) || isEmail(v) ||
    !!amountOf(v) || ORDER.test(v) || (EZ.test(v) && v.length <= 40);
}

function parseOne(lines) {
  const b = { name: '', address: [], pin: '', phone: [], email: '', pay: '', amount: '', amountSeen: '', pending: false, order: '',
    tracking: '', sp24: null };
  let afterCod = false; // the line before was "cod" with no amount: a bare number on this line is the amount
  for (const raw of lines) {
    let v = clean(raw);
    if (!v) continue;
    const codWas = afterCod;
    afterCod = false;
    const pay = payOf(v);
    if (pay) {
      b.pay = pay.pay;
      if (pay.amount) b.amount = pay.amount;
      else afterCod = pay.pay === 'COD';
      const ez = v.match(EZ);
      if (ez) b.tracking = ezOf(ez);
      continue;
    }
    if (PENDING.test(v) || PENDING.test(v.replace(PAY_LABEL, ''))) { b.pending = true; continue; }
    if (codWas && /^[\d,]{2,7}(?:\.\d+)?\s*(?:\/-)?$/.test(v) && Number(v.replace(/[^\d.]/g, '')) < 100000) {
      b.amount = v.replace(/[^\d.]/g, '');
      continue;
    }
    const amount = amountOf(v);
    if (amount) { b.amountSeen = amount; continue; }
    const order = v.match(ORDER);
    if (order) { b.order = order[1].replace(/\s/g, '').toUpperCase(); continue; }
    const ez = v.match(EZ);
    if (ez && EZ_LABEL.test(v.replace(ez[0], ''))) {
      b.tracking = ezOf(ez);
      continue;
    }
    if (SP24.test(v)) { b.sp24 = true; continue; }
    if (isEmail(v)) { b.email = v.replace(EMAIL_LABEL, '').trim(); continue; }
    if (isPhone(v)) { b.phone.push(v.replace(PHONE_LABEL, '').trim()); continue; }
    if (NAME_LABEL.test(v) && !b.name) { b.name = v.replace(NAME_LABEL, '').trim(); continue; }
    if (PIN_LABEL.test(v) && /[1-9]\d{2}\s?\d{3}/.test(v)) {
      b.pin = v.match(/[1-9]\d{2}\s?\d{3}/)[0].replace(/\s/g, '');
      b.address.push(v); // kept as typed: "Pincode: 560004 (Bangalore)"
      continue;
    }
    if (/^[1-9]\d{2}\s?\d{3}$/.test(v)) {
      b.pin = v.replace(/\s/g, '');
      b.address.push('Pincode: ' + b.pin);
      continue;
    }
    v = v.replace(ADDR_LABEL, '');
    if (!b.name && !b.address.length) { b.name = v; continue; }
    b.address.push(v);
  }
  if (!b.pin) {
    const all = b.address.join('\n');
    const six = all.match(/(?:^|\D)[1-9]\d{5}(?!\d)/g);
    if (six) b.pin = six[six.length - 1].replace(/\D/g, '');
    else {
      const split = all.match(/(?:^|\D)([1-9]\d{2}) (\d{3})(?!\d)/);
      if (split) b.pin = split[1] + split[2];
    }
  }
  const pay = b.pay || (b.pending ? '' : 'Prepaid');
  const out = { name: b.name, address: b.address.join('\n'), pin: b.pin, phone: b.phone.join(' / '), email: b.email, pay,
    amount: pay === 'COD' ? b.amount || b.amountSeen : '', tracking: b.tracking, sp24: b.sp24 };
  if (b.order) out.order = b.order;
  return out;
}

/** Pasted text -> one entry per customer. */
export function parseBills(text) {
  const groups = [];
  let cur = [];
  for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
    const l = clean(raw);
    if (l) cur.push(l);
    else if (!raw.trim() && cur.length) { groups.push(cur); cur = []; } // only a truly empty line parts customers
  }
  if (cur.length) groups.push(cur);
  // Customers pasted with no empty line between them: a new one starts after a phone number
  // (and the payment and India Post lines that go with it) when another phone number comes later.
  const blocks = [];
  for (const g of groups) {
    let start = 0;
    for (let i = 0; i < g.length; i++) {
      if (!isPhone(g[i]) || i === start) continue;
      let j = i + 1;
      while (j < g.length && isExtra(g[j])) j++;
      const next = g.slice(j).findIndex(isPhone);
      if (j < g.length && next >= 1) { blocks.push(g.slice(start, j)); start = j; i = j - 1; }
    }
    blocks.push(g.slice(start));
  }
  return blocks.map(parseOne).filter((b) => b.name || b.address);
}
