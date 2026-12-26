// Slow waves of deep sleep. Each one starts somewhere in the cortex, most often near the front, and sweeps
// over the brain. In the deepest sleep the next one follows after about 1.25 s, and each takes about a tenth
// of a second to cross (Massimini et al. 2004, J Neurosci 24:6862). Here a crossing takes about a second, so
// that one can see it.
//
// They come in swells. In Fultz et al. 2019 slow waves were strongest 6.4 s before the CSF. Between two
// swells real slow waves go on, only weaker. Here they pause.
//
// With the sound switched on, a short sound plays once per wave. At the peak of the waves it makes them grow
// (Ngo et al. 2013, Neuron 78:545; Levitt et al. 2026, Sci Transl Med 18:eaea5469). A wave counts as at its peak
// halfway across, and halfway between two peaks is the trough.

import { PERIOD } from './cycle.js';

export const LEAD = 6.4;     // seconds from the strongest slow waves to the fastest inflow
export const EVERY = 1.25;   // seconds from one wave to the next
export const SPEED = 165;    // millimetres per second
export const WIDTH = 32;     // how wide the band of light is, millimetres
export const HALFWAY = 80;   // from the start of a wave to the middle of the cortex, millimetres
export const FAR = 170;      // and to the far end of it
export const AT_ONCE = 3;    // as many waves can be on their way together

const TOP = PERIOD / 4 - LEAD; // the inflow is fastest a quarter of the way through the loop
const FRONT = 3.4 * WIDTH;     // so far ahead of a wave there is nothing to see of it yet,
const TAIL = 5.8 * WIDTH;      // and so far behind it nothing is left, even of the strongest

// Where each wave of a swell starts, in millimetres, and how much too early or too late it comes, in seconds.
// The sixth is the strongest.
const SWELL = [
  [14, 60, -6, 0.06], [28, 52, 22, -0.09], [12, 44, 46, 0.03], [16, -4, 66, 0.11], [34, 50, -4, -0.05], [10, 58, 18, -0.02],
  [20, 56, 6, 0.08], [38, 36, 32, -0.07], [12, 62, 2, 0.02], [18, -62, 52, 0.05], [24, 48, 34, -0.1],
];

/** How strong the slow waves are, from 0 to 1. */
export const swell = (t) => ((1 + Math.cos((2 * Math.PI * (t - TOP)) / PERIOD)) / 2) ** 2;

/** The waves of one loop: where each one starts, when it is halfway across the brain, and how strong it is. */
export const WAVES = SWELL.map(([x, y, z, late], i) => {
  const halfway = (TOP + (i - 5) * EVERY + late + PERIOD) % PERIOD;
  return { start: [x, y, z], halfway, strength: swell(halfway) };
});

/** How strong an older sleeper's waves are, as a share of the young one's. Chosen, as is LESS. */
export const WEAKER = 0.5;

/** How strong a wave gets with the sound. Weak ones gain most. */
export const louder = (strength) => 1.9 * strength ** 0.55;

/** The peaks from one moment up to another, at most a loop later. Moments count on from loop to loop. */
export const peaks = (from, to) => WAVES.map(({ halfway }) => halfway + PERIOD * Math.ceil((from - halfway) / PERIOD)).filter((peak) => peak < to).sort((a, b) => a - b);

/** The last peak before a moment. */
export const lastPeak = (moment) => Math.max(...WAVES.map(({ halfway }) => halfway + PERIOD * Math.floor((moment - halfway) / PERIOD)));

/** Where in its cycle a slow wave is, from 0 at one peak to 1 at the next, and how many seconds the nearest peak is away. */
export function cycle(moment) {
  const last = lastPeak(moment), next = peaks(last + 0.01, last + 0.01 + PERIOD)[0], since = moment - last, until = next - moment;
  const pause = next - last > 1.5 * EVERY; // between two swells
  return { phase: !pause ? since / (next - last) : since < until ? since / EVERY : 1 - until / EVERY, away: Math.min(since, until) };
}

/**
 * How much of its effect a sound has that comes so many seconds after the peak, or before it: all of it near the
 * peak, half of it 50 degrees away, none from 70 degrees on. In Navarrete et al. 2020 (Sleep 43:zsz315) slow waves
 * responded most to sounds up to 50 degrees from the peak. The rest is chosen.
 */
export function effect(late) {
  const x = Math.min(1, Math.max(0, (Math.abs(late) / EVERY * 360 - 30) / 40));
  return 1 - x * x * (3 - 2 * x);
}

/** No waves at all, for visitors who prefer less motion. */
export const NONE = { places: new Float32Array(AT_ONCE * 4), strengths: new Float32Array(AT_ONCE) };

/**
 * The waves on their way at t: for each, the place where it started, how far it has come, and its strength.
 * lift: 0 without the sound, 1 with it. flare: how much brighter they are for a moment, right after a sound.
 * share: 1, or less for an older sleeper.
 */
export function passing(t, lift = 0, flare = 0, share = 1) {
  const places = new Float32Array(AT_ONCE * 4), strengths = new Float32Array(AT_ONCE);
  let n = 0;
  for (const { start, halfway, strength } of WAVES) {
    const since = ((((t - halfway) % PERIOD) + 1.5 * PERIOD) % PERIOD) - PERIOD / 2; // the loop has no beginning
    const far = HALFWAY + since * SPEED;
    if (far < -FRONT || far > FAR + TAIL || n === AT_ONCE) continue;
    places.set([...start, far], n * 4);
    strengths[n++] = share * (strength + lift * (louder(strength) - strength)) * (1 + flare);
  }
  return { places, strengths };
}
