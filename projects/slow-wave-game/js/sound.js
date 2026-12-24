// Soft, short sounds. Each one is placed on the audio clock from the time of the tap itself,
// so a slow frame cannot make it late.

const SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51];

/** 50 ms of pink noise with softened ends, the kind of sound used in these sleep studies. */
export function pinkBurst(ctx) {
  const n = Math.round(ctx.sampleRate * 0.05), ramp = Math.round(ctx.sampleRate * 0.006);
  const buffer = ctx.createBuffer(1, n, ctx.sampleRate);
  const out = buffer.getChannelData(0);
  let a = 0, b = 0, c = 0, power = 0;
  for (let i = -2000; i < n; i++) {
    const white = Math.random() * 2 - 1;
    a = 0.99765 * a + white * 0.099046;
    b = 0.963 * b + white * 0.2965164;
    c = 0.57 * c + white * 1.0526913;
    if (i < 0) continue;
    const fade = Math.min(1, i / ramp, (n - 1 - i) / ramp);
    out[i] = (a + b + c + white * 0.1848) * fade * fade * (3 - 2 * fade);
    power += out[i] ** 2;
  }
  const gain = 0.07 / Math.sqrt(power / n);
  for (let i = 0; i < n; i++) out[i] = Math.max(-0.5, Math.min(0.5, out[i] * gain));
  return buffer;
}

export function playBurst(ctx, buffer, when, level = 1) {
  const source = ctx.createBufferSource(), gain = ctx.createGain();
  source.buffer = buffer;
  gain.gain.value = level;
  source.connect(gain).connect(ctx.destination);
  source.start(when);
}

/** A quiet bell for landing on the peak. It climbs a scale while you keep hitting. */
export function playBell(ctx, step, when) {
  const base = SCALE[Math.min(step, SCALE.length - 1)];
  for (const [ratio, level, length] of [[1, 0.05, 0.9], [2.01, 0.014, 0.5]]) {
    const tone = ctx.createOscillator(), gain = ctx.createGain();
    tone.frequency.value = base * ratio;
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(level, when + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + length);
    tone.connect(gain).connect(ctx.destination);
    tone.start(when);
    tone.stop(when + length + 0.02);
  }
}

export class Sound {
  on = true;
  ctx = null;
  offset = null; // page clock minus audio clock, seconds

  /** Browsers only allow sound after a press, so this is called from one. */
  wake() {
    if (!this.on) return;
    try {
      if (!this.ctx) {
        const Context = window.AudioContext ?? window.webkitAudioContext;
        this.ctx = new Context({ latencyHint: 'interactive' });
        this.burst = pinkBurst(this.ctx);
      }
      if (this.ctx.state !== 'running') {
        this.offset = null;
        this.ctx.resume().catch(() => {});
      }
    } catch {
      this.ctx = null; // no audio on this device: the game plays on without it
    }
  }

  get ready() {
    return this.on && this.ctx?.state === 'running';
  }

  /** Called every frame. The audio clock moves in steps, so the smallest gap is the true one. */
  align() {
    if (!this.ready) return;
    const gap = performance.now() / 1000 - this.ctx.currentTime;
    this.offset = this.offset === null ? gap : Math.min(this.offset + 2e-6, gap);
  }

  /**
   * Audio-clock time at which to start a sound so that it is heard at a moment on the page clock.
   * The device's own delay is taken off, as far as the browser knows it.
   */
  when(pageMs) {
    this.align();
    const own = (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0);
    return Math.max(this.ctx.currentTime, pageMs / 1000 - this.offset - own);
  }

  play(pageMs, level) {
    if (this.ready) playBurst(this.ctx, this.burst, this.when(pageMs), level);
  }

  bell(step, pageMs) {
    if (this.ready) playBell(this.ctx, step, this.when(pageMs));
  }
}
