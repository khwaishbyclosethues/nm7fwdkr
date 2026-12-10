// Reading barcodes: the phone camera, and USB or Bluetooth scanners (they type the code fast and press Enter).

const SAME_CODE_GAP = 1200; // ms a code must be out of view before the same code counts again
const AFTER_SCAN_PAUSE = 900; // ms after any accepted scan before the next one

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
  }

  async start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('This browser cannot use the camera. Open STOCKSHELF in Chrome or Safari (the page must be https).');
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
    } catch (e) {
      if (e.name === 'NotAllowedError') throw new Error('Camera permission was refused. Allow the camera for this site in the browser settings, then try again.');
      if (e.name === 'NotFoundError') throw new Error('No camera was found on this device.');
      throw new Error('The camera could not start: ' + e.message);
    }
    this.video.setAttribute('playsinline', '');
    this.video.muted = true;
    this.video.srcObject = this.stream;
    await this.video.play();
    const track = this.stream.getVideoTracks()[0];
    try {
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      if (caps.focusMode && caps.focusMode.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
      this.hasTorch = !!caps.torch;
    } catch (e) { /* optional */ }
    this.detector = await nativeDetector();
    if (!this.detector) await zxingReader();
    this.loop();
  }

  async torch(on) {
    const track = this.stream && this.stream.getVideoTracks()[0];
    if (!track) return;
    await track.applyConstraints({ advanced: [{ torch: !!on }] });
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = null;
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  get running() {
    return !!this.stream;
  }

  loop() {
    if (!this.stream) return;
    this.timer = setTimeout(async () => {
      if (!this.busy && this.video.readyState >= 2) {
        this.busy = true;
        try {
          const codes = await this.read();
          this.seen(codes);
        } catch (e) { /* a frame that cannot be read is skipped */ }
        this.busy = false;
      }
      this.loop();
    }, this.detector ? 90 : 140);
  }

  async read() {
    const v = this.video;
    if (this.detector) {
      const found = await this.detector.detect(v);
      return found.map((b) => b.rawValue);
    }
    // Read the middle band of the picture, where the guide box is: faster than the whole frame.
    const w = v.videoWidth;
    const hgt = v.videoHeight;
    const bandH = Math.round(hgt * 0.45);
    const scale = Math.min(1, 1280 / w);
    this.canvas.width = Math.round(w * scale);
    this.canvas.height = Math.round(bandH * scale);
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(v, 0, (hgt - bandH) / 2, w, bandH, 0, 0, this.canvas.width, this.canvas.height);
    const img = ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
    const m = await zxingReader();
    const out = await m.readBarcodes(img, { formats: ['Code128'], tryHarder: true, maxNumberOfSymbols: 1 });
    return out.filter((r) => r.isValid).map((r) => r.text);
  }

  seen(codes) {
    const now = Date.now();
    for (const raw of codes) {
      const code = String(raw).trim().toUpperCase();
      if (!code) continue;
      const last = this.lastSeen.get(code);
      this.lastSeen.set(code, now);
      if (now < this.pauseUntil) continue;
      if (last && now - last < SAME_CODE_GAP) continue;
      this.pauseUntil = now + AFTER_SCAN_PAUSE;
      this.onCode(code, 'scan');
    }
  }

  /** Lets the same code count again straight away (for the "scan next piece" button). */
  reset() {
    this.lastSeen.clear();
    this.pauseUntil = 0;
  }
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
