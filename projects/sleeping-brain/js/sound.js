// The sound: 50 ms of pink noise, the kind played in Levitt et al. 2026. Each burst is handed to the audio clock
// ahead of time, so that a slow picture cannot make it late.

const LONG = 0.05, RAMP = 0.006; // seconds: the whole burst, and how long it takes to rise and to fall
const LOUD = 0.07;               // root mean square, where full scale is 1

function pinkBurst(ctx) {
  const n = Math.round(ctx.sampleRate * LONG), ramp = ctx.sampleRate * RAMP;
  const buffer = ctx.createBuffer(1, n, ctx.sampleRate), out = buffer.getChannelData(0);
  let a = 0, b = 0, c = 0, power = 0;
  for (let i = -2000; i < n; i++) { // Paul Kellet's filter, given some time to settle
    const white = Math.random() * 2 - 1;
    a = 0.99765 * a + white * 0.099046;
    b = 0.963 * b + white * 0.2965164;
    c = 0.57 * c + white * 1.0526913;
    if (i < 0) continue;
    const fade = Math.min(1, i / ramp, (n - 1 - i) / ramp);
    out[i] = (a + b + c + white * 0.1848) * fade * fade * (3 - 2 * fade);
    power += out[i] ** 2;
  }
  const gain = LOUD / Math.sqrt(power / n);
  for (let i = 0; i < n; i++) out[i] = Math.max(-0.5, Math.min(0.5, out[i] * gain));
  return buffer;
}

export class Sound {
  ctx = null;
  gaps = []; // page clock minus audio clock, in seconds: the smallest of this half second and of the one before

  /** Browsers only allow sound after a press, so this is called from one. */
  start() {
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext({ latencyHint: 'interactive' });
        this.burst = pinkBurst(this.ctx);
      }
      this.gaps = [];
      this.asked = performance.now();
      this.from = this.ctx.currentTime;
      this.ctx.resume().catch(() => {});
    } catch {
      this.ctx = null; // no audio on this device: the loudspeaker still lights up
    }
  }

  /** Takes back a burst that is still waiting for its moment. */
  hush() {
    this.last?.stop();
    this.last = null;
  }

  stop() {
    this.hush();
    this.ctx?.suspend().catch(() => {});
  }

  get ready() {
    return this.ctx?.state === 'running';
  }

  /** Some headphones take a second or more to start. True while the audio clock stands still, for two seconds at most. */
  get waking() {
    return !!this.ctx && this.ctx.currentTime < this.from + 0.1 && performance.now() < this.asked + 2000;
  }

  /** Called with every picture. The audio clock moves in steps, so the smallest gap of late is the true one. */
  align() {
    if (!this.ready) return;
    const now = performance.now() / 1000, gap = now - this.ctx.currentTime;
    if (!this.gaps.length || now - this.since > 0.5) {
      this.gaps = [gap, now - this.since < 1 ? this.gaps[0] ?? gap : gap]; // later than that, the page was asleep
      this.since = now;
    } else this.gaps[0] = Math.min(this.gaps[0], gap);
  }

  /** Plays a burst that is heard at a moment on the page clock, as far as the browser knows the delay of the device. */
  play(at) {
    this.align();
    const own = (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0);
    this.last = new AudioBufferSourceNode(this.ctx, { buffer: this.burst });
    this.last.connect(this.ctx.destination);
    this.last.start(Math.max(this.ctx.currentTime, at - Math.min(...this.gaps) - own));
  }
}
