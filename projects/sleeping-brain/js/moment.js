// What there is to see at one moment, with or without the sound, in a young or an older sleeper. Moments are in
// seconds and count on from loop to loop. A visit starts at START, and so does every change of the sound or the sleeper.

import { LESS, MORE, PERIOD, blood, csf, inflow, stream, streamed } from './cycle.js';
import { NONE, WEAKER, effect, lastPeak, louder, passing, peaks, swell } from './waves.js';

export const START = 14.5; // first the slow waves swell, then blood makes room, then CSF flows in

const ARRIVES = 0.12; // seconds until the drawn sound has run into the ear
const ease = (x) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };
const narrow = (blood) => (blood < 0 ? 0.4 * (Math.exp(blood / 0.4) - 1) : blood); // vessels get thin, but never vanish

/** The sounds from one moment up to another. Each comes so many seconds after the peak of a wave, or before it. */
export const sounds = (from, to, late = 0) => peaks(from - late, to - late).map((peak) => peak + late);

/**
 * sounding: whether the sound is on. late: seconds from the peak of each wave to its sound, below 0 if it comes early.
 * older: an older sleeper. What the sound does for them the page does not say, so the two never come together.
 * calm: for visitors who prefer less motion, nothing travels. Everything only grows brighter and dimmer in turn.
 */
export function moment(now, { sounding = false, late = 0, older = false, calm = false } = {}) {
  const t = now % PERIOD;
  // The sound makes the waves stronger, and the pulse that follows them larger, if it comes near the peaks.
  const works = sounding ? effect(late) : 0, first = sounding ? sounds(START, START + PERIOD, late)[0] : Infinity;
  const size = older ? LESS : now >= PERIOD ? 1 + (MORE - 1) * works : 1, share = older ? WEAKER : 1;
  const since = now >= first ? now - late - lastPeak(now - late) : Infinity;
  const lift = works * ease((now - first - ARRIVES) / 0.25);
  const flare = since > ARRIVES ? works * 0.45 * ease((since - ARRIVES) / 0.08) * Math.exp((ARRIVES - since) / 0.28) : 0;
  const strong = share * (swell(t) + lift * (louder(swell(t)) - swell(t)));
  return {
    blood: narrow((1 + blood(t, size)) / 2), csf: (1 + csf(t, size)) / 2, speed: inflow(t, size),
    sway: calm ? 0 : csf(t, size), stream: calm ? 0.3 : streamed(t, size), pace: calm ? 1 : stream(t, size),
    waves: calm ? NONE : passing(t, lift, flare, share), even: calm ? 0.6 * strong : 0,
    sounding: sounding ? 1 : 0, since: Math.min(since, 9), strong, calm,
  };
}
