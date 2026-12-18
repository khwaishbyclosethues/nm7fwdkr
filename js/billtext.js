// Reads customer details pasted from WhatsApp, a note or a sheet, for shipping bills.
// One customer after another, with an empty line between them: the name first, then the address with its
// pincode, then the phone number. Lines such as "cod 2599", "prepaid", "24 SP" and an India Post number
// (EZ123456789IN) belong to the customer they are with. Nothing here is sent anywhere or kept.

const PHONE_LABEL = /^(?:mob(?:ile)?|ph(?:one)?|tel|cell|contact|whats\s?app|wa)\b\.?(?:\s*(?:no|number|num)\b\.?)?\s*[:\-–]?\s*/i;
const PIN_LABEL = /^(?:pin\s*code|pincode|pin|postal\s*code|zip(?:\s*code)?)\b\.?\s*[:\-–]?\s*/i;
const NAME_LABEL = /^(?:name|customer(?:\s*name)?)\s*[:\-–]\s*/i;
const ADDR_LABEL = /^(?:address|addr|add)\b\.?\s*[:\-–]\s*/i;
const EMAIL_LABEL = /^e-?mail(?:\s*id)?\b\s*[:\-–]?\s*/i;
const EZ = /\b([A-Z]{2}\d{9}IN)\b/i;
const SP24 = /^(?:24\s*sp|sp\s*24|speed\s*post\s*24(?:\s*h(?:ou)?rs?)?)$/i;
const PENDING = /^(?:payment\s+)?pending\b/i;

/** A line that is only a phone number (or two), with or without "Mob:" in front. */
export function isPhone(line) {
  const v = String(line || '').trim().replace(PHONE_LABEL, '');
  if (!v || !/^[\d\s+\-().\/,]+$/.test(v)) return false;
  return v.split(/[\/,]/).some((x) => { const d = x.replace(/\D/g, ''); return d.length >= 10 && d.length <= 13; });
}

/** "cod 2599", "COD ₹2,599", "COD 3900/-" or "prepaid". */
export function payOf(line) {
  const v = String(line || '').trim();
  const m = v.match(/^(?:cod|c\.o\.d\.?|cash\s+on\s+delivery)(?![a-z])[\s:=\-–]*(?:(?:amount|amt|rs\.?|inr|₹)[\s:=\-–.]*)*([\d,]+(?:\.\d+)?)?/i);
  if (m) return { pay: 'COD', amount: m[1] ? m[1].replace(/,/g, '') : '' };
  if (/^(?:pre-?paid|paid|payment\s+(?:done|received)|online\s+paid)\b/i.test(v)) return { pay: 'Prepaid', amount: '' };
  return null;
}

function isEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v.replace(EMAIL_LABEL, '').trim());
}

/** A line that still belongs to the customer above it: a payment, an India Post number, an email, a phone. */
function isExtra(line) {
  const v = String(line || '').trim();
  return isPhone(v) || !!payOf(v) || PENDING.test(v) || SP24.test(v) || isEmail(v) || (EZ.test(v) && v.length <= 40);
}

function parseOne(lines) {
  const b = { name: '', address: [], pin: '', phone: [], email: '', pay: '', amount: '', tracking: '', sp24: null };
  for (const raw of lines) {
    let v = String(raw).replace(/\s+/g, ' ').trim().replace(/^[*•·>]\s*/, '');
    if (!v) continue;
    const pay = payOf(v);
    if (pay) {
      b.pay = pay.pay;
      if (pay.amount) b.amount = pay.amount;
      const ez = v.match(EZ);
      if (ez) b.tracking = ez[1].toUpperCase();
      continue;
    }
    if (PENDING.test(v)) continue;
    const ez = v.match(EZ);
    if (ez && /^(?:barcode|tracking|trk|article|ip|india\s*post|speed\s*post|no\.?|number|id|[\s:#\-–.])*$/i.test(v.replace(ez[0], ''))) {
      b.tracking = ez[1].toUpperCase();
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
  return { name: b.name, address: b.address.join('\n'), pin: b.pin, phone: b.phone.join(' / '), email: b.email, pay: b.pay,
    amount: b.amount, tracking: b.tracking, sp24: b.sp24 };
}

/** Pasted text -> one entry per customer. */
export function parseBills(text) {
  const groups = [];
  let cur = [];
  for (const l of String(text || '').replace(/\r/g, '').split('\n')) {
    if (l.trim()) cur.push(l);
    else if (cur.length) { groups.push(cur); cur = []; }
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
