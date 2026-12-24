// Two computers that listen to the same trace as the player. Each is handed one sample at a
// time, as it happens, and keeps its own memory. Neither has any access to later samples.
import { LAG_MS } from './scoring.js';

const WINDOW_S = 1.3; // how much of the recent trace the predictor fits
const STRIDE = 5; // fit every 5th sample of that window (50 per second)
const REFIT = 2; // refit on every 2nd new sample (every 8 ms)

function invert3([[a, b, c], [d, e, f], [g, h, i]]) {
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const k = 1 / (a * A + b * B + c * C);
  return [
    [A * k, (c * h - b * i) * k, (b * f - c * e) * k],
    [B * k, (a * i - c * g) * k, (c * d - a * f) * k],
    [C * k, (b * g - a * h) * k, (a * e - b * d) * k],
  ];
}

/**
 * Predicts the next peak. It fits a sine wave to the last 1.3 s of samples, extends the fit
 * forward, and asks for a sound once the next peak is no further away than the sound takes to play.
 */
export class PeakPredictor {
  constructor(fs, lagMs = LAG_MS) {
    this.lagS = lagMs / 1000;
    this.count = 0;
    this.armed = false;
    this.points = Math.floor((WINDOW_S * fs) / STRIDE);
    this.memory = new Float32Array(this.points * STRIDE);
    // The arithmetic that depends only on frequency is worked out once.
    this.candidates = [];
    for (let hz = 0.5; hz < 1.71; hz += 0.05) {
      const w = 2 * Math.PI * hz;
      const cos = [], sin = [];
      const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      for (let i = 0; i < this.points; i++) {
        const t = (-i * STRIDE) / fs;
        const row = [Math.cos(w * t), Math.sin(w * t), 1];
        cos.push(row[0]);
        sin.push(row[1]);
        for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) m[p][q] += row[p] * row[q];
      }
      this.candidates.push({ w, cos, sin, inverse: invert3(m) });
    }
  }

  /** The best-fitting sine wave: how far its next peak is, as an angle and in seconds. */
  nextPeak() {
    const { points, memory, count } = this;
    const size = memory.length;
    let best = null;
    for (const c of this.candidates) {
      let p = 0, q = 0, r = 0;
      for (let i = 0; i < points; i++) {
        const v = memory[(count - 1 - i * STRIDE) % size];
        p += v * c.cos[i];
        q += v * c.sin[i];
        r += v;
      }
      const [x, y, z] = c.inverse;
      const a = x[0] * p + x[1] * q + x[2] * r;
      const b = y[0] * p + y[1] * q + y[2] * r;
      const offset = z[0] * p + z[1] * q + z[2] * r;
      const explained = a * p + b * q + offset * r; // largest where the fit error is smallest
      if (!best || explained > best.explained) best = { explained, a, b, w: c.w };
    }
    const angle = (Math.atan2(best.b, best.a) + 2 * Math.PI) % (2 * Math.PI);
    return { angle, seconds: angle / best.w };
  }

  /** Take one new sample. Returns the time its sound will play if it asks for one now. */
  push(t, uv) {
    this.memory[this.count % this.memory.length] = uv;
    this.count++;
    if (this.count < this.memory.length || this.count % REFIT) return null;
    const { angle, seconds } = this.nextPeak();
    if (Math.abs(angle - Math.PI) < Math.PI / 2) this.armed = true; // one sound per wave: re-arm in the trough
    if (!this.armed || seconds > this.lagS) return null;
    this.armed = false;
    return t + this.lagS;
  }
}

/**
 * How far the smoothed trace has to drop before the peak counts as seen. This is the smallest whole
 * number that calls no more than 1 peak in 20 too soon, for either sleeper. A larger drop would be
 * surer, but later, and would make waiting look worse than it is.
 */
export const DROP_UV = 6;

/** Waits instead of predicting. It smooths the trace a little and calls the peak after that drop. */
export class TurnDetector {
  constructor(fs, dropUv = DROP_UV, smoothS = 0.16) {
    this.dropUv = dropUv;
    this.recent = new Float32Array(Math.round(smoothS * fs));
    this.count = 0;
    this.highest = -Infinity;
    this.armed = false;
  }

  /** Take one new sample. Returns the current time when the turn becomes visible. */
  push(t, uv) {
    this.recent[this.count++ % this.recent.length] = uv;
    if (this.count < this.recent.length) return null;
    const level = this.recent.reduce((a, b) => a + b, 0) / this.recent.length;
    if (level < 0) {
      this.armed = true;
      this.highest = -Infinity;
      return null;
    }
    if (!this.armed) return null;
    if (level > this.highest) this.highest = level;
    if (level >= this.highest - this.dropUv) return null;
    this.armed = false;
    return t;
  }
}
