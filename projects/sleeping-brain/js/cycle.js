// The one thing that happens: blood volume in the brain rises and falls, and CSF makes room for it.
//
// Fultz et al. 2019 (Science 366:628) measured waves of CSF inflow at 0.05 Hz in non-REM sleep, about one
// every 20 seconds. Inflow followed the fall in blood volume, that is, its rate of change. So here the CSF
// moves fastest midway and rests at the turning points. A plain sine stands in for waves that vary in life.
//
// Each function takes the size of the pulse: 1 without the sound, MORE with it, or LESS for an older sleeper.
// Whatever its size, a pulse starts from the most blood, so one pulse can follow another of a different size without
// a jump, and both sleepers start from the same picture.

export const PERIOD = 20; // seconds
export const MORE = 1.7;  // a pulse with the sound. Chosen for the eye: the abstract of the study gives no number
export const LESS = 0.5;  // a pulse of an older sleeper. Chosen too: Bailes, Williams et al. 2026 (Nat Aging 6:2780)
                          // found smaller waves of CSF and of the blood signal in older adults. They do not
                          // report slower ones, so the pace stays the same here

const turn = (t) => (2 * Math.PI * t) / PERIOD;

/** Blood volume in the brain, from 1 (most) to -1 (least), or lower with the sound. It starts to fall at t = 0. */
export const blood = (t, size = 1) => 1 - size * (1 - Math.cos(turn(t)));

/** CSF inside the skull, from -1 to 1 or higher. The skull cannot grow, so it takes up what the blood gives back. */
export const csf = (t, size) => -blood(t, size);

/** Speed of the CSF, from 1 (fastest inflow) to -1 (fastest outflow), or more with the sound. */
export const inflow = (t, size = 1) => size * Math.sin(turn(t));

// The third ventricle, the foramen of Monro and the lateral ventricle flow one way. Their speed swells with
// the inflow and never reaches zero.
const SWELL = 0.45;
const TRIPS = 1; // times the light runs the whole route in one period; a whole number, so the loop closes

export const stream = (t, size) => 1 + SWELL * inflow(t, size);

/** How far the one-way stream has come, in routes, from 0 up to 1 and then from 0 again. */
export function streamed(t, size = 1) {
  const far = TRIPS * (t / PERIOD + (SWELL * size * (1 - Math.cos(turn(t)))) / (2 * Math.PI));
  return far - Math.floor(far);
}
