import { sampleAt, simulate } from './waves.js';
import { PeakPredictor, TurnDetector } from './predictor.js';
import { LAG_MS, Timekeeper, describe } from './scoring.js';
import { coaching, review } from './words.js';
import { MAX_MARKS, Sea } from './sea.js';
import { Trace, layout } from './trace.js';
import { Sound } from './sound.js';
import { NAMES, drawChart } from './chart.js';
import { showResults } from './results.js';

const $ = (id) => document.getElementById(id);
const game = $('game'), cue = $('cue'), progress = $('progress'), result = $('result'), ready = $('ready'), next = $('next');

const still = matchMedia('(prefers-reduced-motion: reduce)');
const sea = new Sea($('sea')), trace = new Trace($('trace')), sound = new Sound();

// ?seed=7 plays the same waves every time, which helps when comparing runs.
const asked = Number(new URLSearchParams(location.search).get('seed'));
let played = 0;
const newSeed = (idle) => (asked && !idle ? asked + played++ : crypto.getRandomValues(new Uint32Array(1))[0]);

const HEARD_S = 4; // seconds of trace the computers get before play starts, all of it on screen

// leadIn waves are for watching, the next ones count. In the practice, the first few are drawn ahead of time.
const ROUNDS = {
  practice: { leadIn: 1, scored: 8, guided: 5, opening: ['Tap in the gold zone', `The sound follows ${LAG_MS} ms later`], start: null },
  young: { leadIn: 2, scored: 10, guided: 0, opening: ['Watch the rhythm'], start: ['Catch every peak', 'Tap before it comes'] },
  older: { leadIn: 2, scored: 10, guided: 0, opening: ['Smaller, less regular waves'], start: ['Catch every peak', 'Tap before it comes'] },
};

let state = 'intro';
let view = null;
let round = null; // the waves on screen
let finished = {}; // completed rounds, by sleeper
let light = 0, lowered = 1;
let frameMs = 1000 / 60, lastFrame = 0, drift = 0;
let spellMs = 0, spellFrames = 0, slowSpells = 0;

/* ---------- Rounds ---------- */

/** An idle round only moves in the background, behind the text. */
function newRound(sleeper, idle, startMs) {
  const { leadIn, scored, guided } = ROUNDS[sleeper];
  const sim = simulate({ sleeper, seed: newSeed(idle), leadIn: idle ? 0 : leadIn, scored: idle ? 26 : scored });
  round = {
    sim, sleeper, idle, startMs,
    guided: idle ? [] : sim.waves.slice(0, guided),
    next: Math.max(0, Math.round((-HEARD_S - sim.t0) * sim.fs)), // first sample the computers hear
    predictor: new PeakPredictor(sim.fs),
    detector: new TurnDetector(sim.fs),
    you: new Timekeeper(sim.waves),
    predicted: new Timekeeper(sim.waves),
    waited: new Timekeeper(sim.waves),
    taps: [], turned: [], rings: [], lit: [], streak: 0, prompted: false, unguided: false,
  };
  sea.show(sim);
}

const secondsAt = (ms) => (ms - round.startMs) / 1000;

/** Hand both computers every sample up to the present, one at a time and never beyond it. */
function listen(now) {
  const { sim } = round;
  for (; round.next < sim.n; round.next++) {
    const t = sim.t0 + round.next / sim.fs;
    if (t > now) return;
    const uv = sim.trace[round.next];
    const soundAt = round.predictor.push(t, uv);
    if (soundAt !== null) round.predicted.add(soundAt);
    const turnedAt = round.detector.push(t, uv);
    if (turnedAt === null) continue;
    const call = round.waited.add(turnedAt);
    if (call && !call.repeat) markTurn(call.wave);
  }
}

/** Remember how high the line reached around a peak, so that marks can sit clear above it. */
function markTurn(wave) {
  wave.topUv = -Infinity;
  for (let s = -0.12; s <= 0.12; s += 0.004) wave.topUv = Math.max(wave.topUv, sampleAt(round.sim, round.sim.trace, wave.peak + s));
  round.turned.push(wave);
}

function play(sleeper) {
  const { leadIn, scored, opening } = ROUNDS[sleeper];
  state = 'switching';
  game.dataset.state = 'play';
  result.hidden = ready.hidden = $('paused').hidden = true;
  $('sleeper').textContent = NAMES[sleeper];
  $('restart').textContent = sleeper === 'practice' ? 'Restart the practice' : 'Restart this sleeper';
  progress.replaceChildren(...Array.from({ length: scored }, () => document.createElement('li')));
  $('tally').textContent = `Catch all ${scored} peaks`;
  say('');
  document.activeElement?.blur();
  // Let the old waves fade before the new ones take their place.
  setTimeout(() => {
    newRound(sleeper, false, performance.now() + 350);
    state = 'play';
    say(...opening, 'hint hold');
    performance.mark('round-start', { startTime: round.startMs, detail: { sleeper, seed: round.sim.seed, leadIn, scored } });
  }, 280);
}

function finish() {
  if (round.sleeper === 'practice') {
    showReady();
    return;
  }
  const done = {
    sleeper: round.sleeper, sim: round.sim,
    you: round.you.results(), predictor: round.predicted.results(), waiting: round.waited.results(),
  };
  done.review = review(done);
  finished[round.sleeper] = done;
  state = 'result';
  game.dataset.state = 'result';
  say('');
  showResult();
}

/* ---------- Taps ---------- */

/** The time of the press itself, on the page clock, however late this code runs. */
function pressTime(event) {
  const now = performance.now();
  return event.timeStamp > 0 && event.timeStamp <= now + 1 && now - event.timeStamp < 1000 ? event.timeStamp : now;
}

/** A tap asks for a sound, which plays one lag later. The wave is caught or missed by the sound. */
function tap(event) {
  const ms = pressTime(event);
  const tapAt = secondsAt(ms), time = tapAt + LAG_MS / 1000;
  const scored = round.you.add(time);
  sound.wake();
  sound.play(ms + LAG_MS, scored?.repeat ? 0.45 : 1);
  round.rings.push({ time, strength: scored?.repeat ? 0.4 : 1 });
  if (!scored) return;
  round.taps.push({ tapAt, time, wave: scored.wave, repeat: scored.repeat, errorMs: scored.errorMs, ...describe(scored.errorMs) });
  if (scored.repeat) say('One tap per wave', '', 'hint show');
}

/** Once both the sound and the peak have been and gone, say how it went. */
function tell(landed) {
  landed.told = true;
  const { ms, side, caught, wave } = landed;
  if (caught) {
    round.lit.push({ time: wave.peak, from: performance.now() });
    sound.bell(round.streak++, performance.now());
    say('Caught', side ? `${ms} ms ${side}` : 'exactly on the peak', 'hit show');
  } else {
    round.streak = 0;
    say(`${ms} ms ${side}`, advice(), 'show');
  }
  if (!wave.counts) return;
  progress.children[wave.number - 1].className = caught ? 'hit' : 'tapped';
  const counted = round.taps.filter((t) => t.told && t.wave.counts);
  $('tally').textContent = `Caught ${counted.filter((t) => t.caught).length} of ${ROUNDS[round.sleeper].scored}`;
}

/** Help after two misses on the same side: every time in the practice, once in a round. */
function advice() {
  const [last, previous] = round.taps.filter((t) => t.told).reverse();
  if (round.nudged || !previous || previous.caught || previous.side !== last.side) return '';
  round.nudged = round.sleeper !== 'practice';
  return last.side === 'late' ? 'Tap before the peak' : 'Wait a little longer';
}

function say(text, detail = '', style = '') {
  cue.className = '';
  cue.firstElementChild.textContent = text;
  cue.lastElementChild.textContent = detail;
  if (!style) return;
  void cue.offsetWidth; // restart the fade
  cue.className = style;
}

/* ---------- Results ---------- */

const games = () => ['young', 'older'].map((sleeper) => finished[sleeper]).filter(Boolean);

function showResult() {
  showResults(games());
  offer($('headline'), next);
}

function showReady() {
  state = 'ready';
  game.dataset.state = 'ready';
  say('');
  const { title, advice: note } = coaching(round.you.results());
  $('ready-title').textContent = title;
  $('ready-note').textContent = note;
  ready.hidden = false;
  offer($('ready-title'), $('go'));
}

/** Read out the heading, then offer the button. Someone still tapping along should not press anything by accident. */
function offer(heading, button) {
  const buttons = heading.closest('section').querySelectorAll('button'), links = document.querySelectorAll('.back');
  for (const b of buttons) b.disabled = true;
  for (const a of links) a.inert = true;
  heading.focus({ preventScroll: true });
  setTimeout(() => {
    for (const b of buttons) b.disabled = false;
    for (const a of links) a.inert = false;
    if (document.activeElement === heading) button.focus({ preventScroll: true });
  }, 1200);
}

function begin(sleeper) {
  if (sleeper !== 'older') finished = {};
  sound.wake();
  play(sleeper);
}

$('start').addEventListener('click', () => begin('practice'));
$('skip').addEventListener('click', () => begin('young'));
$('go').addEventListener('click', () => begin('young'));
$('again').addEventListener('click', () => begin('practice'));
$('restart').addEventListener('click', () => begin(round.sleeper));
next.addEventListener('click', () => begin(finished.older ? 'young' : 'older'));

/* ---------- Controls ---------- */

game.addEventListener('pointerdown', (event) => {
  if (state !== 'play' || event.button !== 0 || event.target.closest('button')) return;
  event.preventDefault();
  tap(event);
});
game.addEventListener('contextmenu', (event) => { if (state === 'play') event.preventDefault(); });

for (const type of ['keydown', 'keyup']) {
  document.addEventListener(type, (event) => {
    if (event.code !== 'Space' || (state !== 'play' && state !== 'switching')) return;
    event.preventDefault(); // the space bar belongs to the game, not to a focused button
    if (type === 'keydown' && !event.repeat && state === 'play') tap(event);
  });
}

$('sound').addEventListener('click', (event) => {
  sound.on = !sound.on;
  event.currentTarget.setAttribute('aria-pressed', sound.on);
  event.currentTarget.lastElementChild.textContent = sound.on ? 'Sound on' : 'Sound off';
  sound.wake();
  if (event.detail) event.currentTarget.blur();
});

for (const button of document.querySelectorAll('[data-about]')) button.addEventListener('click', () => $('about').showModal());
$('about').addEventListener('click', (event) => { if (event.target === $('about')) $('about').close(); });

// A round cannot be fair if the page was out of sight for part of it.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden || (state !== 'play' && state !== 'switching')) return;
  state = 'paused';
  game.dataset.state = 'paused';
  say('');
  $('paused').hidden = false;
});

/* ---------- Drawing ---------- */

function place() {
  const { clientWidth: width, clientHeight: height } = game;
  if (!width || !height) return;
  const sized = view?.width === width && view?.height === height && view?.dpr === devicePixelRatio;
  view = layout(width, height, devicePixelRatio || 1, lowered * lowered * (3 - 2 * lowered));
  if (sized) return;
  sea.resize(view);
  trace.resize(view);
  game.style.setProperty('--now-x', `${view.nowX}px`);
  game.style.setProperty('--cue-y', `${Math.round(layout(width, height, 1, 0).horizonY - 14)}px`);
  if (state === 'result') drawChart($('chart'), games());
}

/** Average the frame time over short spells. After three slow ones in a row, see if the sea is to blame. */
function pace(gap) {
  if (gap > 3000) return; // the page was asleep
  spellMs += gap;
  spellFrames++;
  if (spellMs < 600) return;
  const average = spellMs / spellFrames;
  spellMs = spellFrames = 0;
  slowSpells = average > 21 ? slowSpells + 1 : 0;
  if (slowSpells < 3) return;
  sea.ease(average);
  slowSpells = 0;
}

function frame(stamp) {
  requestAnimationFrame(frame);
  const gap = stamp - lastFrame;
  lastFrame = stamp;
  if (gap > 4 && gap < 50) frameMs += (gap - frameMs) * 0.08;
  pace(gap);
  const step = Math.min(gap, 60) / 1000;
  drift += step;

  const playing = state === 'play';
  const quiet = still.matches && !playing;
  const toward = (value, goal, perSecond) => (value < goal ? Math.min(goal, value + step * perSecond) : Math.max(goal, value - step * perSecond));
  lowered = still.matches ? (state === 'intro' ? 1 : 0) : toward(lowered, state === 'intro' ? 1 : 0, 1.3);
  const swapping = state === 'switching' || (round.idle && secondsAt(stamp) > round.sim.waves.at(-1).peak);
  const covered = state === 'result' || state === 'ready';
  light = toward(light, swapping ? 0 : covered || state === 'paused' ? 0.3 : 1, covered ? 1.6 : 3.6);
  place();
  if (!view) return;

  if (round.idle && swapping && state !== 'switching' && light === 0) newRound(round.sleeper, true, stamp);
  if (covered && !round.idle && light <= 0.3) newRound(round.sleeper, true, stamp);

  const now = secondsAt(performance.now());
  if (!round.idle && playing) {
    listen(now);
    follow(now);
    sound.align();
  }

  // A frame reaches the screen about one refresh after it is drawn, so draw it for that moment.
  const shown = quiet ? 0.35 : secondsAt(stamp + frameMs);
  const age = (r) => shown - r.time;
  const rings = still.matches ? [] : round.rings.filter((r) => age(r) >= 0 && age(r) < 2.4).map((r) => [
    r.time, view.baseY - sampleAt(round.sim, round.sim.slow, r.time) * view.pxPerUv, age(r), r.strength,
  ]);
  const lit = round.lit.slice(-MAX_MARKS).map((l) => {
    const s = (performance.now() - l.from) / 1000;
    return [l.time, Math.min(1, s / 0.08) * (0.4 + 0.6 * Math.exp(-s * 1.6))];
  });
  sea.draw(view, { now: shown, light, drift: quiet ? 0 : drift, rings, lit });
  trace.draw(view, {
    round: round.sim, now: shown, light: Math.max(light, 0.001), taps: round.taps,
    turned: round.turned, guided: round.guided,
  });
}

/** Everything that happens because time has passed: prompts, how a tap went, misses, the end. */
function follow(now) {
  const { sim, taps, guided } = round, { start } = ROUNDS[round.sleeper];
  for (const landed of taps) if (!landed.told && !landed.repeat && now >= Math.max(landed.time, landed.wave.peak)) tell(landed);
  const first = sim.waves.find((w) => w.counts);
  if (start && !round.prompted && now >= first.start - 0.25) {
    round.prompted = true;
    say(...start, 'hint show');
  }
  if (guided.length && !round.unguided && now >= guided.at(-1).end - 0.1) {
    round.unguided = true;
    say('Now without the guide', '', 'hint show');
  }
  for (const wave of sim.waves) {
    if (wave.counts && now >= wave.end && !round.you.errors.has(wave.number)) progress.children[wave.number - 1].className = 'missed';
  }
  if (now > sim.waves.at(-1).end + 0.4) finish();
}

newRound('young', true, performance.now());
requestAnimationFrame(frame);
