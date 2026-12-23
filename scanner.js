const { readBarcodes, prepareZXingModule } = window.ZXingWASM;
prepareZXingModule({
  overrides: {
    locateFile: (path, prefix) =>
      path.endsWith('.wasm') ? new URL('vendor/zxing_reader.wasm', document.baseURI).href : prefix + path,
  },
});

const OPTIONS = { formats: ['EAN13', 'EAN8', 'UPCA', 'Code128'], maxNumberOfSymbols: 1, tryHarder: true };
const REPEAT_MS = 1500; // barkod bu kadar süre görünmezse aynı ürün yeniden okunabilir

export class Scanner {
  constructor(video, onCode, onFailure) {
    Object.assign(this, { video, onCode, onFailure, stream: null, session: 0 });
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  // Bir pencere açıkken okuma durur.
  get paused() { return Boolean(document.querySelector('dialog[open]')); }
  get running() { return Boolean(this.stream); }

  async start() {
    this.stop();
    const session = this.session;
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotSupportedError');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    if (session !== this.session) { stream.getTracks().forEach((t) => t.stop()); return; }
    this.stream = stream;
    this.video.srcObject = stream;
    await this.video.play();
    this.loop(session).catch((err) => {
      if (session === this.session) { this.stop(); this.onFailure(err); }
    });
  }

  stop() {
    this.session++;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  // Videonun yalnızca ekranda görünen kısmını al.
  grab() {
    const { videoWidth: vw, videoHeight: vh, clientWidth: cw, clientHeight: ch } = this.video;
    if (!vw || !cw) return null;
    const scale = Math.max(cw / vw, ch / vh);
    const sw = cw / scale, sh = ch / scale;
    const w = Math.round(Math.min(sw, 1280)), h = Math.round(w * sh / sw);
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx.drawImage(this.video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, w, h);
    return this.ctx.getImageData(0, 0, w, h);
  }

  async loop(session) {
    let candidate = null, accepted = null, seenAt = 0;
    while (session === this.session) {
      const image = this.paused ? null : this.grab();
      if (image) {
        const [hit] = await readBarcodes(image, OPTIONS);
        if (session !== this.session) return;
        const now = performance.now();
        if (accepted && now - seenAt > REPEAT_MS) accepted = null;
        const text = hit?.isValid ? hit.text : null;
        if (text && text === accepted) {
          seenAt = now;
        } else if (text && text === candidate && !this.paused) {
          // Yanlış okumaya karşı art arda iki aynı sonuç iste.
          accepted = text;
          seenAt = now;
          this.onCode(text);
        }
        if (text) candidate = text;
      }
      await new Promise((r) => setTimeout(r, 60));
    }
  }
}
