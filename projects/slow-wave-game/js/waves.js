// Simulated sleep EEG: slow waves one after another, with the faster activity that rides on them.
// Every sample is generated here from random numbers. Nothing comes from a recording.

export const FS = 250; // samples per second

// Peak heights are the group averages in Wunderlin et al. 2022, Table 2 (37.7 and 25.5 µV).
// Older adults' waves are about 0.1 Hz slower (Mander et al. 2017) and less regular
// (El Kanbi et al. 2026).
//
// The faster activity copies deep sleep in the public Sleep-EDF recordings, measured with
// tools/measure-eeg.mjs: power4 is its power at 4 Hz (µV² per Hz) and fall is how steeply the
// power drops from there as the frequency rises.
//
// The gaps between large waves in those recordings vary by about 27% in young and 30% in older
// people. periodCv and heightCv are set by hand below that, so that the rhythm can be learned
// in a minute, and the difference between the two sleepers is exaggerated.
export const SLEEPERS = {
  practice: { peakUv: 38, hz: 0.9, periodCv: 0.08, heightCv: 0.1, power4: 18, fall: 2.9, spindleUv: 8 },
  young: { peakUv: 38, hz: 0.95, periodCv: 0.16, heightCv: 0.22, power4: 18, fall: 2.9, spindleUv: 10 },
  older: { peakUv: 26, hz: 0.85, periodCv: 0.27, heightCv: 0.26, power4: 12, fall: 2.5, spindleUv: 7 },
};

const FASTER_HZ = [2, 35]; // the range of the faster activity, as on a usual EEG display
const CALM = 3; // turns down 2 to 4 Hz, so that the crest you can see stays close to the true peak
const SWELL = 0.3; // makes the faster activity swell and fade as much as in the recordings
const HEIGHTS = [0.6, 1.5]; // no wave is lower or higher than this, times the average
const SPINDLE_CHANCE = 0.2; // how many waves carry a spindle
const DRIFT_S = 0.6; // how long a speed-up or slow-down lasts
const LIMIT = 1.6; // how far the speed and the swell can stray, in standard deviations
const TROUGH_SHARPNESS = 0.08; // makes troughs narrow and deep, peaks broad

export function makeRandom(seed) {
  let s = seed >>> 0;
  const uniform = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
  return { uniform, normal };
}

const smoothstep = (a, b, x) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

// A soft limit: it keeps every wave within the range of a real one, and rules out bursts that would hide it.
const limited = (z) => LIMIT * Math.tanh(z / LIMIT);

// One cycle, peak at phase 0 with height 1.
const shape = (phase) =>
  (Math.cos(phase) - TROUGH_SHARPNESS * Math.cos(2 * phase)) / (1 - TROUGH_SHARPNESS);

// The speed wanders within a cycle, so a cycle averages part of the wander away.
// This converts the wanted spread of cycle lengths into the spread of the wander.
function driftSpread(cv, hz) {
  const r = DRIFT_S * hz;
  return cv / Math.sqrt(2 * r * (1 - r * (1 - Math.exp(-1 / r))));
}

// Faster activity: many small waves at once, with sizes that follow the measured spectrum.
function fasterActivity(n, { power4, fall }, random) {
  const out = new Float32Array(n);
  const [lowest, highest] = FASTER_HZ, count = 150;
  const step = Math.log(highest / lowest) / count;
  for (let k = 0; k < count; k++) {
    const hz = lowest * Math.exp((k + random.uniform()) * step);
    const power = power4 * (hz / 4) ** -fall * Math.min(1, (hz / 4) ** CALM);
    const size = Math.sqrt(2 * power * hz * step);
    const cos = Math.cos((2 * Math.PI * hz) / FS), sin = Math.sin((2 * Math.PI * hz) / FS);
    const start = 2 * Math.PI * random.uniform();
    let x = Math.cos(start), y = Math.sin(start);
    for (let i = 0; i < n; i++) {
      out[i] += size * y;
      [x, y] = [x * cos - y * sin, y * cos + x * sin];
    }
  }
  // Let it swell and fade over a second or two, keeping the average power.
  const keep = Math.exp(-1 / (1.2 * FS)), kick = Math.sqrt(1 - keep * keep);
  let z = random.normal();
  for (let i = 0; i < n; i++) {
    z = keep * z + kick * random.normal();
    out[i] *= Math.exp(SWELL * limited(z) - SWELL * SWELL);
  }
  return out;
}

// A sleep spindle: a burst at 12 to 14 Hz, about a second long, riding on the top of a slow wave.
function addSpindle(out, centre, uv, random) {
  const hz = 12.2 + 1.6 * random.uniform(), spread = (0.18 + 0.1 * random.uniform()) * FS;
  const size = uv * (0.7 + 0.6 * random.uniform()), start = 2 * Math.PI * random.uniform();
  const from = Math.max(0, Math.round(centre - 3 * spread)), to = Math.min(out.length, centre + 3 * spread);
  for (let i = from; i < to; i++) {
    out[i] += size * Math.exp(-0.5 * ((i - centre) / spread) ** 2) * Math.cos(start + (2 * Math.PI * hz * i) / FS);
  }
}

/**
 * Generate one round. Time 0 is the start of play; earlier samples are the trace already on
 * screen. The first `leadIn` waves are for watching, the next `scored` count.
 *
 * Returns the full trace (µV), the slow wave underneath it, and each wave's true peak time
 * with the troughs either side of it.
 */
export function simulate({ sleeper, seed, leadIn = 2, scored = 10, historyS = 16, tailS = 2 }) {
  const { peakUv, hz, periodCv, heightCv, spindleUv } = SLEEPERS[sleeper];
  const random = makeRandom(seed);
  const spread = driftSpread(periodCv, hz);
  const keep = Math.exp(-1 / (FS * DRIFT_S));
  const kick = Math.sqrt(1 - keep * keep);

  // Phase in cycles. Start so that time 0 falls on a downslope, just after a peak.
  const cyclesNeeded = Math.ceil(historyS * hz * 1.6) + leadIn + scored + 4;
  const phase = [];
  let z = random.normal();
  let cycles = 0;
  while (cycles < cyclesNeeded) {
    phase.push(cycles);
    z = keep * z + kick * random.normal();
    cycles += (hz * Math.exp(spread * limited(z) - (spread * spread) / 2)) / FS;
  }

  const crossing = (target) => {
    let lo = 0, hi = phase.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (phase[mid] < target) lo = mid; else hi = mid;
    }
    return (lo + (target - phase[lo]) / (phase[hi] - phase[lo])) / FS;
  };

  // Put time 0 a quarter cycle after the first peak that leaves enough history behind it.
  let first = 1;
  while (crossing(first + 0.2) < historyS) first++;
  const zero = Math.round(crossing(first + 0.2) * FS);
  const from = zero - Math.round(historyS * FS);
  const lastWave = first + leadIn + scored;
  const to = Math.min(phase.length, Math.ceil((crossing(lastWave + 0.5) + tailS) * FS));

  const heights = Array.from({ length: cyclesNeeded + 2 }, () =>
    Math.min(HEIGHTS[1], Math.max(HEIGHTS[0], 1 + heightCv * random.normal())));

  const n = to - from;
  const slow = new Float32Array(n);
  const trace = fasterActivity(n, SLEEPERS[sleeper], random);
  for (let k = 0; k < cyclesNeeded; k++) {
    if (random.uniform() < SPINDLE_CHANCE) addSpindle(trace, crossing(k + 0.2 * random.uniform()) * FS - from, spindleUv, random);
  }
  for (let i = 0; i < n; i++) {
    const c = phase[from + i];
    const k = Math.floor(c);
    // Height changes around the trough, so each peak sits exactly at a whole cycle.
    const blend = smoothstep(0.25, 0.75, c - k);
    const height = heights[k] * (1 - blend) + heights[k + 1] * blend;
    slow[i] = peakUv * height * shape(2 * Math.PI * c);
    trace[i] += slow[i];
  }

  const at = (target) => crossing(target) - zero / FS;
  const waves = [];
  for (let k = first + 1; k <= lastWave; k++) {
    const number = k - first - leadIn;
    waves.push({
      number, // 1..scored for waves that count, 0 or below for the lead-in
      counts: number >= 1,
      start: at(k - 0.5),
      peak: at(k),
      end: at(k + 0.5),
      heightUv: peakUv * heights[k],
    });
  }

  return { sleeper, seed, fs: FS, t0: -(zero - from) / FS, n, trace, slow, waves };
}

/** Value of a sampled signal at time t, interpolated between samples. */
export function sampleAt(round, signal, t) {
  const x = Math.min(round.n - 1.001, Math.max(0, (t - round.t0) * round.fs));
  const i = Math.floor(x);
  return signal[i] + (signal[i + 1] - signal[i]) * (x - i);
}
