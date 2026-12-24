// Every sentence that depends on how the round went. Pure functions, so each case can be tested.
import { LAG_MS, median, summarize } from './scoring.js';

/** The numbers a finished round is described with. */
export function review({ sleeper, you, predictor, waiting }) {
  const turnMs = Math.round(median(waiting.filter((e) => e !== null)));
  return {
    sleeper,
    you: summarize(you),
    predictor: summarize(predictor),
    turnMs, // how long after the peak the turn can be seen
    waitMs: turnMs + LAG_MS, // where the sound lands if you wait for that
  };
}

export function headline({ you, predictor }) {
  if (!you.tapped) return 'No taps that time';
  const mine = you.caught, theirs = predictor.caught, all = you.waves;
  if (mine === theirs) return `You and the predictor both caught ${mine === all ? `all ${all}` : `${mine} of ${all}`} peaks`;
  const start = mine === all ? `You caught all ${all} peaks` : `You caught ${mine} of ${all} peaks`;
  return mine > theirs ? `${start} and beat the predictor’s ${theirs}` : `${start}. The predictor caught ${theirs}.`;
}

/** The same result, short enough to sit beside the name of the sleeper. */
export function verdict({ you, predictor }) {
  return you.tapped ? `you caught ${you.caught}, the predictor ${predictor.caught}` : `no taps, the predictor caught ${predictor.caught}`;
}

/** What the dashed line means, and how many of this player's taps were made in time. */
export function lesson({ turnMs, waitMs }, sounds) {
  const line = `You can only see a peak once it has passed, here ${turnMs} ms later. Add the ${LAG_MS} ms lag, and a sound that waits for it lands ${waitMs} ms late, at the dashed line.`;
  const made = sounds.filter((e) => e !== null);
  if (!made.length) return `${line} The predictor does not wait.`;
  const before = made.filter((e) => e < LAG_MS).length, after = made.length - before; // the tap itself came one lag sooner
  const taps = made.length === 1 ? 'Your tap' : 'All of your taps';
  if (!after) return `${line} ${taps} came before the peak, so you were predicting too.`;
  if (!before) return `${line} ${taps} came after the peak, which is too late to catch it.`;
  if (before >= after) return `${line} ${before} of your ${made.length} taps came before the peak, so ${before === 1 ? 'that one was a prediction' : 'those were predictions'}.`;
  return `${line} ${after} of your ${made.length} taps came after the peak, which is too late to catch it.`;
}

export const TAKEAWAY = 'Predicting the peak works better than waiting for it.';

const HARDER = 2; // a smaller drop than this is luck, not difficulty

/** How the older sleeper compared with the young one. It only says "harder" when it clearly was. */
export function comparison(young, older) {
  const goal = 'A system that plays sound during sleep has to do this live.';
  const waves = 'The older sleeper’s waves are smaller and less regular.';
  const change = (who) => (young[who].caught === older[who].caught ? `${older[who].caught} both times` : `${young[who].caught}, then ${older[who].caught}`);
  if (!young.you.tapped || !older.you.tapped) return `${waves} The predictor caught ${change('predictor')}. ${goal}`;
  const scores = `You caught ${change('you')}. The predictor caught ${change('predictor')}.`;
  const harder = ['you', 'predictor'].every((who) => young[who].caught - older[who].caught >= HARDER);
  return `${harder ? 'Smaller, less regular waves were harder for both of you.' : waves} ${scores} ${goal}`;
}

/** After the practice: how it went, and one thing to change. */
export function coaching(sounds) {
  const { waves, tapped, caught } = summarize(sounds);
  if (!tapped) return { title: 'No taps that time', advice: 'Tap, click or press space just before each peak.' };
  const middle = Math.round(median(sounds.filter((e) => e !== null)));
  let advice = 'Follow the big slow wave, not the small ripples on it.';
  if (caught >= 0.8 * waves) advice = 'That is the timing you need.';
  else if (middle > 60) advice = `Your sounds mostly came late, by about ${middle} ms. Each one needs ${LAG_MS} ms to play, so tap earlier.`;
  else if (middle < -60) advice = `Your sounds mostly came early, by about ${-middle} ms. Wait a little longer.`;
  return { title: `You caught ${caught === waves ? `all ${waves}` : `${caught} of ${waves}`}`, advice };
}

/** The line beside each row of dots. */
export function rowNote(summary) {
  if (!summary.tapped) return 'no taps';
  return `caught ${summary.caught}, average miss ${Math.round(summary.missMs)} ms`;
}

export const timing = (errorMs) => {
  if (errorMs === null) return 'skipped';
  const ms = Math.round(Math.abs(errorMs));
  return ms === 0 ? '0 ms' : `${ms} ms ${errorMs < 0 ? 'early' : 'late'}`;
};
