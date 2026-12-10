// What the screens share: who is signed in, what they may do, and small saved preferences.

export const S = {
  me: null,
  codeHandler: null, // what the current screen does with a code from a USB/Bluetooth scanner
};

// Stock actions as staff see them. dir: +1 adds pieces, -1 takes them away, 0 neither.
export const ACTIONS = {
  RECEIVE: { label: 'Received', short: 'Received', dir: 1, help: 'New pieces arrived (from a supplier or another place).' },
  TAILOR_IN: { label: 'From tailor', short: 'From tailor', dir: 1, help: 'A finished piece came back from the tailor.' },
  RETURN: { label: 'Return / exchange back', short: 'Return', dir: 1, help: 'A customer sent a piece back.' },
  SALE: { label: 'Shop sale', short: 'Shop sale', dir: -1, help: 'Sold in the shop (the bill is made in your billing app).' },
  PACK: { label: 'Packing online order', short: 'Packed', dir: -1, help: 'Packed for an online or WhatsApp/Instagram order.' },
  EXCHANGE_OUT: { label: 'Exchange sent out', short: 'Exchange out', dir: -1, help: 'A replacement piece sent to a customer.' },
  TRANSFER: { label: 'Move between places', short: 'Moved', dir: 0, help: 'Pieces moved between CP Tank and Kolkata.' },
  COUNT: { label: 'Stock count', short: 'Count', dir: 0, help: 'Scan every piece on the shelf; save the count at the end.' },
  ADJUST: { label: 'Hand correction', short: 'Correction', dir: 0, help: 'Set a number by hand. Shown with the hand symbol.' },
};

export const ORDER_SOURCES = [
  { value: 'website', label: 'Website order', help: 'The website already took this piece off when the order came in.' },
  { value: 'WhatsApp / Instagram', label: 'WhatsApp / Instagram', help: 'The website count goes down now.' },
  { value: 'Other', label: 'Other', help: 'The website count goes down now.' },
];

export function can(perm) {
  return !!(S.me && S.me.perms && S.me.perms[perm]);
}

export function canMove(action) {
  return !!(S.me && S.me.actions && S.me.actions.includes(action));
}

export function remember(key, value) {
  try { localStorage.setItem('ss_' + key, JSON.stringify(value)); } catch (e) { /* ignore */ }
}

export function recall(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem('ss_' + key) || 'null');
    return v === null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

export function go(hash) {
  if (location.hash !== '#' + hash) location.hash = hash;
}
