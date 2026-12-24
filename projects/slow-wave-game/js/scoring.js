// The rules of the game, the same for the player and for the computers. What counts is where the
// sound lands. It plays a fixed time after it is asked for, like the hardware in a real system.

export const LAG_MS = 100; // from the tap, or from the predictor's decision, to the sound
export const CATCH_MS = 100; // a sound this close to the peak has caught the wave

/** Collects one sound per wave. A wave runs from one trough to the next. */
export class Timekeeper {
  constructor(waves) {
    this.waves = waves;
    this.errors = new Map(); // wave number -> milliseconds, negative when early
  }

  /** t is when the sound plays. Returns the wave it lands in and how far off the peak it is. */
  add(t) {
    const wave = this.waves.find((w) => t >= w.start && t < w.end);
    if (!wave) return null;
    const errorMs = (t - wave.peak) * 1000;
    const repeat = this.errors.has(wave.number);
    if (!repeat) this.errors.set(wave.number, errorMs);
    return { wave, errorMs, repeat };
  }

  /** Errors for the waves that count, in order. null where there was nothing on a wave. */
  results() {
    return this.waves.filter((w) => w.counts).map((w) => this.errors.get(w.number) ?? null);
  }
}

export function describe(errorMs) {
  const ms = Math.round(Math.abs(errorMs));
  return { ms, side: ms === 0 ? '' : errorMs < 0 ? 'early' : 'late', caught: ms <= CATCH_MS };
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function summarize(errors) {
  const hit = errors.filter((e) => e !== null);
  return {
    waves: errors.length,
    tapped: hit.length,
    missMs: mean(hit.map(Math.abs)), // average distance from the peak, early or late
    biasMs: mean(hit), // average with sign: positive means late overall
    caught: hit.filter((e) => describe(e).caught).length,
  };
}
