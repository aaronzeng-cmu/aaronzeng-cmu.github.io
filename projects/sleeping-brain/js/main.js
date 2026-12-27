import { loadAnatomy } from './anatomy.js';
import { PERIOD } from './cycle.js';
import { START, moment, sounds } from './moment.js';
import { Scene } from './scene.js';
import { Sound } from './sound.js';
import { Turn } from './turn.js';
import { REST, compose } from './view.js';
import { EVERY, cycle, effect } from './waves.js';

const $ = (id) => document.getElementById(id);
const page = $('page'), canvas = $('scene'), hint = $('hint'), line = $('line'), button = $('sound'), note = $('about');
const timing = $('timing'), when = $('when'), dot = timing.querySelector('i');
const named = line.querySelectorAll('b'); // the words for what one can see and hear
const light = timing.querySelector('path + path'), passing = $('passing'); // on the small wave, and where it is
const sleeper = $('sleeper'), [young] = sleeper.querySelectorAll('input');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ?at=5 stops the clock 5 seconds into the loop, &sound shows it with the sound, &sound=0.6 with one that comes
// 0.6 seconds after the peaks, &older an older sleeper, &yaw=0&pitch=0 sets the view. For comparing pictures.
const asked = new URLSearchParams(location.search), ask = (name) => (asked.has(name) ? Number(asked.get(name)) : null);
const stopped = ask('at');

const OPENING = 1.0, OPENING_S = 5; // the head starts turned this much further (radians) and settles in this time
const HINT_S = 9;                   // if nobody has turned the head by then, show that it can be done
const AHEAD = 0.4;                  // each sound is handed to the audio clock so many seconds early

let scene, size, place;
let shown = 0, seconds = 0, last = 0;
let clock = START, due = START;     // the moment on show, and up to when the sounds have been handed over
let wanted = false, sounding = false, bright = 1; // the switch, what is on show, and the light while it changes
let aimed = 0, late = 0;            // seconds from each peak to its sound: where the dot is, and what is on show
let old = false, older = false;     // the sleeper: what the switch says, and who is on show
let spellMs = 0, spellFrames = 0, slowSpells = 0;

const turn = new Turn(canvas, {
  yaw: ask('yaw') ?? REST.yaw, pitch: ask('pitch') ?? REST.pitch, calm,
  onTouch: () => { page.dataset.touched = ''; },
});
const settled = calm || stopped !== null || asked.has('yaw');

// Newer browsers open the note without a script, older ones need this.
document.querySelector('[data-about]').addEventListener('click', (event) => { event.preventDefault(); note.showModal(); });
note.addEventListener('click', (event) => { if (event.target === note) note.close(); });

const sound = new Sound();
// The sound was studied in younger adults, so it brings back the young sleeper, and the older one sleeps without it.
button.addEventListener('click', () => {
  wanted = !wanted;
  wanted ? sound.start() : sound.stop();
  if (wanted) { aim(0); young.checked = true; old = false; }
  label();
});
sleeper.addEventListener('change', () => {
  old = !young.checked;
  if (!old || !wanted) return;
  wanted = false;
  sound.stop();
  label();
});

function label() {
  button.dataset.on = wanted;
  button.lastElementChild.textContent = wanted ? 'Stop the sound' : 'Play a soft sound';
}

/** Puts the dot on the small wave, so many degrees after its peak. */
function put(degrees) {
  dot.style.left = `${50 + degrees / 5}%`;
  dot.style.top = `${24.5 - 16.5 * Math.cos((degrees * Math.PI) / 180)}px`;
}

/** The sound is to come so many degrees after the peaks. */
function aim(degrees) {
  put(degrees);
  when.value = degrees;
  aimed = (degrees / 360) * EVERY;
  const how = Math.abs(degrees) === 180 ? 'in the trough' : `${Math.abs(aimed).toFixed(2)} seconds`;
  when.setAttribute('aria-valuetext', !degrees ? 'at the peak of the wave' : `${how} ${degrees < 0 ? 'before' : 'after'} the peak`);
  if (aimed !== late) sound.hush();
}

// The dot follows the finger or the mouse along the wave, and the sound rests meanwhile. Let go near the peak or
// a trough, the dot settles there.
let held = null;
const under = ({ clientX }) => { const { left, width } = timing.getBoundingClientRect(); return Math.max(-180, Math.min(180, ((clientX - left) / width - 0.5) * 500)); };
timing.addEventListener('pointerdown', (event) => {
  if (event.button || held !== null) return;
  held = event.pointerId;
  timing.setPointerCapture(held);
  timing.dataset.moved = '';
  sound.hush();
  put(under(event));
});
timing.addEventListener('pointermove', (event) => { if (event.pointerId === held) put(under(event)); });
timing.addEventListener('pointerup', (event) => {
  if (event.pointerId !== held) return;
  held = null;
  const at = under(event);
  aim([-180, 0, 180].find((stop) => Math.abs(at - stop) <= 15) ?? Math.round(at / 10) * 10);
  when.focus({ preventScroll: true }); // the arrow keys carry on from here
});
timing.addEventListener('pointercancel', (event) => {
  if (event.pointerId !== held) return;
  held = null;
  aim(Number(when.value));
});
when.addEventListener('input', () => { timing.dataset.moved = ''; aim(Number(when.value)); });

/** Whenever the sound or the sleeper changes, the story starts over, so that one can compare. The light dims meanwhile,
    and stays low until the first sound can be heard. */
function change(step) {
  const settled = wanted === sounding && (!wanted || aimed === late) && old === older;
  bright = settled ? Math.min(1, bright + step / 0.6) : Math.max(0, bright - step / 0.3);
  if (bright > 0 || (wanted && sound.waking)) return;
  clock = due = START;
  takeOver();
}

/** From now on, what is on show is what the button, the dot and the switch ask for. */
function takeOver() {
  sounding = wanted;
  late = aimed;
  older = old;
  page.dataset.line = older ? 'older' : !sounding ? 'without' : effect(late) > 0 ? 'with' : 'other';
}

/** Every slow wave gets its sound. Not while someone reads the note or moves the dot. seconds: when this picture is due. */
function playSounds(seconds) {
  sound.align();
  const until = clock + AHEAD;
  if (!sound.ready || note.open || held !== null) { due = clock; return; }
  for (const at of sounds(due, until, late)) sound.play(seconds + at - clock);
  due = until;
}

/** The page also works as a picture, for browsers that cannot draw the scene. */
function giveUp(reason) {
  if (page.dataset.state === 'still') return;
  console.info('Showing a still picture instead of the moving head:', reason);
  page.dataset.state = 'still';
  $('still').src = $('still').dataset.src;
  $('still').hidden = false;
  page.dataset.line = 'without'; // the line that goes with the picture
  for (const lit of [line, ...named]) lit.removeAttribute('style');
  canvas.hidden = button.hidden = sleeper.hidden = true;
  sound.stop();
  scene = null;
}

function fit() {
  const { clientWidth: width, clientHeight: height } = page, dpr = devicePixelRatio || 1;
  if (!width || !height || (size?.width === width && size.height === height && size.dpr === dpr)) return;
  size = { width, height, dpr };
  place = compose(width, height);
  turn.reach = 95 * place.scale; // about the radius of the head
  scene.resize(size, scene.detail);
  placeHint();
}

/** The hint goes below the neck and above the text, or below the chin where the neck runs off the page. */
function placeHint() {
  const { width, height } = size, text = line.getBoundingClientRect().top, lowest = text > place.y ? text - 34 : height - 46;
  hint.style.left = `${Math.round(place.x - (width > height ? 14 : 0) * place.scale)}px`;
  hint.style.top = `${Math.round(Math.min(place.y + 128 * place.scale, lowest))}px`;
}

/** Average the frame time over short spells. After three slow ones in a row, see if the drawing is to blame. */
function pace(gap) {
  if (gap > 3000) return; // the page was asleep
  spellMs += gap;
  spellFrames++;
  if (spellMs < 600) return;
  const average = spellMs / spellFrames;
  spellMs = spellFrames = 0;
  slowSpells = average > 24 ? slowSpells + 1 : 0;
  if (slowSpells < 3) return;
  slowSpells = 0;
  if (!scene.ease(average)) giveUp('this device draws it too slowly');
}

/** The words glow with what they name, and the dot with the sound. */
function glow({ strong, blood, since }) {
  const heard = Math.exp(-since / 0.26), strength = { waves: strong, blood, csf: 1 - blood, sound: heard };
  for (const word of named) {
    word.style.opacity = (1 - 0.28 * (1 - strength[word.className])).toFixed(3);
    word.style.textShadow = `0 0 ${(22 * strength[word.className]).toFixed(1)}px`;
  }
  dot.style.boxShadow = `0 0 0 4px var(--night), 0 0 ${(26 * heard).toFixed(1)}px ${(9 * heard).toFixed(1)}px var(--tone)`;
}

function frame(stamp) {
  if (!scene) return;
  requestAnimationFrame(frame);
  const gap = stamp - last;
  if (gap < 12) return; // 60 pictures a second are plenty
  last = stamp;
  if (stopped === null) pace(gap); // pictures to compare are always drawn in full detail
  if (!scene) return;
  const step = Math.min(gap, 250) / 1000; // in time with the sounds, unless the page was asleep
  seconds += step;
  clock += step;
  shown = Math.min(1, shown + step / 1.8);
  if (stopped === null) change(step);
  if (sounding && wanted && aimed === late) playSounds(stamp / 1000);
  fit();
  if (!place) return;

  if (!settled && !('touched' in page.dataset) && seconds < OPENING_S) {
    turn.yaw = REST.yaw + OPENING * (1 - seconds / OPENING_S) ** 3;
  }
  turn.step(step);
  if (seconds > HINT_S) page.dataset.waited = '';

  const at = stopped === null ? clock : stopped + PERIOD;
  const now = moment(at, { sounding, late, older, calm }), smooth = (x) => x * x * (3 - 2 * x);
  if (held !== null) now.since = 9; // nor does the loudspeaker light up
  scene.draw(turn, place, { ...now, show: stopped === null ? smooth(shown) * (0.1 + 0.9 * smooth(bright)) : 1 });
  if (page.dataset.state === 'loading') { // now there is something to see
    page.dataset.state = 'moving';
    button.hidden = sleeper.hidden = false;
    placeHint(); // they have pushed the text up
  }
  glow(now);
  line.style.opacity = smooth(bright).toFixed(2);
  if (!sounding || calm) return;
  const { phase, away } = cycle(at); // the light is at the peak of the small wave when the wave in the brain is
  passing.setAttribute('gradientTransform', `translate(${(32 + 72 * phase).toFixed(1)})`);
  light.style.opacity = (Math.min(1, 0.3 + now.strong) * Math.min(1, Math.max(0, (0.95 - away) / 0.2))).toFixed(2);
}

if (stopped !== null) {
  wanted = asked.has('sound');
  old = asked.has('older') && !wanted;
  sleeper.querySelector(`[value="${old ? 'older' : 'young'}"]`).checked = true;
  aim((ask('sound') / EVERY) * 360);
  label();
  takeOver();
}

// A function, because the website's minifier leaves out a file that waits for something outside of one.
async function start() {
  scene = new Scene(canvas);
  if (!window.anatomy) throw new Error('This browser cannot unpack the anatomy');
  scene.show(await loadAnatomy(window.anatomy)); // index.html started this download
  last = performance.now();
  requestAnimationFrame(frame);
}
start().catch((error) => giveUp(error.message));
