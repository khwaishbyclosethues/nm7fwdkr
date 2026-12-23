// Reading barcodes: the phone camera, and USB or Bluetooth scanners (they type the code fast and press Enter).

const SAME_CODE_GAP = 1000; // ms a code must be out of the box before the same code counts again
const AFTER_SCAN_PAUSE = 600; // ms after any accepted scan before the next one
const READ_GAP = 35; // ms between one picture read and the next (the camera gives a new picture every 33 ms)
const STEADY_READS = 2; // a sticker counts once it is read this many times in a row (not while the camera sweeps past)
const STEADY_TIME = 700; // ms: reads further apart than this do not count as in a row

let zxing = null;
async function zxingReader() {
  if (!zxing) {
    zxing = import('../vendor/zxing-reader.js').then(async (m) => {
      await m.prepareZXingModule({
        overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? new URL('../vendor/' + path, import.meta.url).href : prefix + path) },
        fireImmediately: true,
      });
      return m;
    });
  }
  return zxing;
}

async function nativeDetector() {
  if (!('BarcodeDetector' in window)) return null;
  try {
    const formats = await window.BarcodeDetector.getSupportedFormats();
    if (!formats.includes('code_128')) return null;
    return new window.BarcodeDetector({ formats: ['code_128'] });
  } catch (e) {
    return null;
  }
}

/**
 * A camera scanner shown in a <video>. onCode(code) is called once per piece.
 * Usage: const cam = new CameraScanner(video, onCode); await cam.start(); cam.stop();
 */
export class CameraScanner {
  constructor(video, onCode) {
    this.video = video;
    this.onCode = onCode;
    this.stream = null;
    this.timer = null;
    this.lastSeen = new Map();
    this.pauseUntil = 0;
    this.canvas = document.createElement('canvas');
    this.busy = false;
    this.steady = null; // { code, n, at }: the sticker nearest the middle and how many reads in a row
    this.gen = 0; // each start gets a new number, so a read loop from before a stop never keeps running
    this.starting = null;
  }

  /** Starts the camera, or, when it is already on, shows its picture in this.video. */
  async start() {
    if (this.stream) {
      if (this.video.srcObject !== this.stream) {
        this.video.srcObject = this.stream;
        await this.video.play().catch(() => {});
      }
      return;
    }
    if (!this.starting) {
      const p = this.open().finally(() => { if (this.starting === p) this.starting = null; });
      this.starting = p;
    }
    return this.starting;
  }

  async open() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('This browser cannot use the camera. Open STOCKSHELF in Chrome or Safari (the page must be https).');
    }
    const g = this.gen;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      if (g !== this.gen) { stream.getTracks().forEach((t) => t.stop()); return; } // switched off while it was starting
      this.stream = stream;
    } catch (e) {
      if (e.name === 'NotAllowedError') throw new Error('Camera permission was refused. Allow the camera for this site in the browser settings, then try again.');
      if (e.name === 'NotFoundError') throw new Error('No camera was found on this device.');
      throw new Error('The camera could not start: ' + e.message);
    }
    this.video.setAttribute('playsinline', '');
    this.video.muted = true;
    this.video.srcObject = this.stream;
    await this.video.play();
    if (g !== this.gen) return; // switched off while starting
    const track = this.stream.getVideoTracks()[0];
    try {
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      if (caps.focusMode && caps.focusMode.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
      this.hasTorch = !!caps.torch;
    } catch (e) { /* optional */ }
    this.detector = await nativeDetector();
    if (!this.detector) await zxingReader();
    if (g !== this.gen || !this.stream) return; // switched off while starting
    this.gen += 1;
    this.loop(this.gen);
  }

  async torch(on) {
    const track = this.stream && this.stream.getVideoTracks()[0];
    if (!track) return;
    await track.applyConstraints({ advanced: [{ torch: !!on }] });
  }

  stop() {
    this.gen += 1;
    this.starting = null;
    clearTimeout(this.timer);
    this.timer = null;
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  get running() {
    return !!this.stream;
  }

  loop(gen) {
    if (!this.stream || gen !== this.gen) return;
    this.timer = setTimeout(async () => {
      if (gen !== this.gen) return;
      if (!this.busy && this.video.readyState >= 2) {
        this.busy = true;
        try {
          const codes = await this.read();
          if (gen === this.gen) this.seen(codes);
        } catch (e) { /* a frame that cannot be read is skipped */ }
        this.busy = false;
      }
      this.loop(gen);
    }, READ_GAP);
  }

  /**
   * The part of the video picture inside the white guide box, in video pixels. The video fills its
   * box (object-fit: cover), so part of the picture can be cut off at the sides or top.
   */
  guideBox() {
    const v = this.video;
    const w = v.videoWidth, hgt = v.videoHeight;
    const guide = v.parentElement && v.parentElement.querySelector('.cam-guide');
    const er = v.getBoundingClientRect();
    const gr = guide ? guide.getBoundingClientRect() : null;
    if (!gr || !er.width || !er.height || !gr.width) {
      return { x0: w * 0.08, x1: w * 0.92, y0: hgt * 0.3, y1: hgt * 0.7 }; // not on screen: the middle band
    }
    const scale = Math.max(er.width / w, er.height / hgt);
    const ox = (er.width - w * scale) / 2, oy = (er.height - hgt * scale) / 2;
    const fx = (x) => Math.max(0, Math.min(w, (x - er.left - ox) / scale));
    const fy = (y) => Math.max(0, Math.min(hgt, (y - er.top - oy) / scale));
    return { x0: fx(gr.left), x1: fx(gr.right), y0: fy(gr.top), y1: fy(gr.bottom) };
  }

  /** The codes whose middle is inside the guide box, the one nearest the middle of the box first. */
  async read() {
    const v = this.video;
    const box = this.guideBox();
    const found = []; // { code, x, y } in video pixels
    if (this.detector) {
      for (const b of await this.detector.detect(v)) {
        const r = b.boundingBox;
        found.push({ code: b.rawValue, x: r ? r.x + r.width / 2 : NaN, y: r ? r.y + r.height / 2 : NaN });
      }
    } else {
      // Read only around the guide box: faster than the whole picture, and stickers outside it are not seen.
      const w = v.videoWidth, hgt = v.videoHeight;
      const bw = box.x1 - box.x0, bh = box.y1 - box.y0;
      const cx0 = Math.max(0, box.x0 - bw * 0.08), cx1 = Math.min(w, box.x1 + bw * 0.08);
      const cy0 = Math.max(0, box.y0 - bh * 0.25), cy1 = Math.min(hgt, box.y1 + bh * 0.25);
      const scale = Math.min(1, 1280 / (cx1 - cx0));
      this.canvas.width = Math.max(1, Math.round((cx1 - cx0) * scale));
      this.canvas.height = Math.max(1, Math.round((cy1 - cy0) * scale));
      const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(v, cx0, cy0, cx1 - cx0, cy1 - cy0, 0, 0, this.canvas.width, this.canvas.height);
      const img = ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
      const m = await zxingReader();
      // The careful way on every picture: the quick way can miss a second sticker in the box.
      const out = await m.readBarcodes(img, { formats: ['Code128'], tryHarder: true, maxNumberOfSymbols: 4 });
      for (const r of out) {
        if (!r.isValid) continue;
        const p = r.position;
        const pts = p ? [p.topLeft, p.topRight, p.bottomRight, p.bottomLeft].filter(Boolean) : [];
        const mx = pts.length ? pts.reduce((t, q) => t + q.x, 0) / pts.length : NaN;
        const my = pts.length ? pts.reduce((t, q) => t + q.y, 0) / pts.length : NaN;
        found.push({ code: r.text, x: cx0 + mx / scale, y: cy0 + my / scale });
      }
    }
    return pickInBox(found, box);
  }

  /**
   * codes: the codes in the guide box, nearest the middle first. At most one piece counts per read:
   * the sticker nearest the middle, once it has been read STEADY_READS times in a row. A sticker that
   * was counted does not count again while it stays in the box (and for SAME_CODE_GAP after it leaves).
   */
  seen(codes) {
    const now = Date.now();
    const list = codes.map((raw) => String(raw).trim().toUpperCase()).filter(Boolean);
    // Counted stickers still in the box stay counted, even when another sticker is nearer the middle.
    for (const code of list) {
      const last = this.lastSeen.get(code);
      if (last !== undefined && now - last < SAME_CODE_GAP) this.lastSeen.set(code, now);
    }
    const best = list[0];
    if (!best) return; // a blurred picture: keep waiting
    if (this.lastSeen.get(best) === now) { this.steady = null; return; } // the sticker nearest the middle was counted already
    const st = this.steady;
    this.steady = st && st.code === best && now - st.at < STEADY_TIME ? { code: best, n: st.n + 1, at: now } : { code: best, n: 1, at: now };
    if (this.steady.n < STEADY_READS) return;
    if (now < this.pauseUntil) return; // a new sticker straight after another: it counts once the pause ends
    this.lastSeen.set(best, now);
    this.pauseUntil = now + AFTER_SCAN_PAUSE;
    this.steady = null;
    this.onCode(best, 'scan');
  }

  /** Lets the same code count again straight away (for the "scan next piece" button). */
  reset() {
    this.lastSeen.clear();
    this.pauseUntil = 0;
    this.steady = null;
  }
}

/** Keeps the codes whose middle is inside the box, sorted by how near they are to its middle. */
export function pickInBox(found, box) {
  const mx = (box.x0 + box.x1) / 2, my = (box.y0 + box.y1) / 2;
  const located = found.filter((f) => Number.isFinite(f.x) && Number.isFinite(f.y));
  // A reader that gives no position: trust it only when it saw one code.
  if (!located.length) return found.length === 1 ? [found[0].code] : [];
  return located
    .filter((f) => f.x >= box.x0 && f.x <= box.x1 && f.y >= box.y0 && f.y <= box.y1)
    .sort((a, b) => Math.hypot(a.x - mx, a.y - my) - Math.hypot(b.x - mx, b.y - my))
    .map((f) => f.code);
}

/**
 * USB and Bluetooth scanners act like a keyboard: they type the code very fast and press Enter.
 * Fast typing anywhere on the page (outside text boxes) is taken as a scan.
 * Typing into a code box is told apart the same way: fast = scanned, slow = typed by hand.
 */
export class KeyTiming {
  constructor() { this.reset(); }
  reset() { this.times = []; }
  key() { this.times.push(performance.now()); }
  /** True when the keys came as fast as a scanner sends them. */
  wasScanner() {
    const t = this.times;
    if (t.length < 4) return false;
    let total = 0;
    for (let i = 1; i < t.length; i++) total += t[i] - t[i - 1];
    return total / (t.length - 1) < 35;
  }
}

export function listenForWedge(onCode) {
  let buf = '';
  const timing = new KeyTiming();
  let last = 0;
  function handler(e) {
    const tgt = e.target;
    if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT' || tgt.isContentEditable)) return;
    const now = performance.now();
    if (now - last > 120) { buf = ''; timing.reset(); }
    last = now;
    if (e.key === 'Enter') {
      if (buf.length >= 4 && timing.wasScanner()) {
        e.preventDefault();
        onCode(buf.trim().toUpperCase(), 'scan');
      }
      buf = '';
      timing.reset();
      return;
    }
    if (e.key.length === 1) {
      buf += e.key;
      timing.key();
    }
  }
  document.addEventListener('keydown', handler);
  return () => document.removeEventListener('keydown', handler);
}
