// The results picture: the average slow wave, with a dot for where each sound landed against its peak.
import { sampleAt } from './waves.js';
import { CATCH_MS } from './scoring.js';
import { rowNote, timing, verdict } from './words.js';

const NS = 'http://www.w3.org/2000/svg';
export const NAMES = { practice: 'Practice', young: 'Young sleeper', older: 'Older sleeper' };

function add(parent, tag, attributes = {}, text) {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

/** The same scale for every panel, wide enough for the furthest dot. */
function reach(games) {
  const all = games.flatMap((g) => [...g.you, ...g.predictor]).filter((e) => e !== null);
  const widest = Math.max(0, ...all.map(Math.abs));
  return Math.min(700, Math.max(400, Math.ceil((widest + 15) / 100) * 100));
}

/** The slow wave without its ripples. Ten waves are too few to average those away, and only the slow wave is scored. */
function averageWave({ sim }, range) {
  const counted = sim.waves.filter((w) => w.counts);
  const points = [];
  for (let ms = -range; ms <= range; ms += 8) {
    const sum = counted.reduce((s, w) => s + sampleAt(sim, sim.slow, w.peak + ms / 1000), 0);
    points.push([ms, sum / counted.length]);
  }
  return points;
}

/** How tall each part is: roomy for one sleeper, tighter for two, tightest for two on a phone. */
function sizes(width, panels) {
  if (panels === 1) return width < 470 ? { wave: 84, row: 52, name: 28, dot: 5 } : { wave: 92, row: 58, name: 0, dot: 5 };
  return width < 370 ? { wave: 46, row: 34, name: 27, dot: 4.5 } : { wave: 62, row: 42, name: 28, dot: 4.5 };
}

function panel(host, game, { range, panels, axis }) {
  const width = host.clientWidth, size = sizes(width, panels);
  const above = size.name > 0; // names sit above their dots instead of beside them
  const left = above ? 7 : 178, right = width - 7;
  const waveTop = 20, firstRow = waveTop + size.wave + 12;
  const rows = [
    { key: 'you', name: 'You', errors: game.you, summary: game.review.you },
    { key: 'them', name: 'Predictor', errors: game.predictor, summary: game.review.predictor },
  ];
  const bottom = firstRow + rows.length * (size.row + size.name);
  const height = bottom + (axis ? 26 : 2);
  const x = (ms) => left + ((ms + range) / (2 * range)) * (right - left);

  if (panels > 1) {
    const title = document.createElement('h3'), score = document.createElement('small');
    title.textContent = `${NAMES[game.sleeper]} `;
    score.textContent = verdict(game.review);
    title.append(score);
    host.append(title);
  }
  const svg = add(host, 'svg', {
    width, height, viewBox: `0 0 ${width} ${height}`, role: 'img',
    'aria-label': `${NAMES[game.sleeper]}. You: ${rowNote(rows[0].summary)}. Predictor: ${rowNote(rows[1].summary)}. `
      + `A sound that waits until the peak can be seen lands ${game.review.waitMs} ms after it.`,
  });
  add(svg, 'rect', { x: x(-CATCH_MS), width: x(CATCH_MS) - x(-CATCH_MS), y: 4, height: bottom - 4, class: 'catch' });

  const step = range > 500 ? 400 : 200;
  for (const ms of [-step, step]) add(svg, 'line', { x1: x(ms), x2: x(ms), y1: waveTop + size.wave * 0.6, y2: bottom, class: 'grid' });

  // The average wave, drawn to the same height scale for both sleepers.
  const y = (uv) => waveTop + size.wave * (0.5 - uv / 88);
  const line = averageWave(game, range).map(([ms, uv], i) => `${i ? 'L' : 'M'}${x(ms).toFixed(1)} ${y(uv).toFixed(1)}`).join('');
  const shade = add(add(svg, 'defs'), 'linearGradient', {
    id: `shade-${game.sleeper}`, gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0, y1: y(38), y2: y(4),
  });
  add(shade, 'stop', { offset: 0, class: 'shade-top' });
  add(shade, 'stop', { offset: 1, class: 'shade-end' });
  add(svg, 'path', { d: `${line}L${right} ${y(-46)}L${left} ${y(-46)}Z`, fill: `url(#shade-${game.sleeper})` });
  add(svg, 'path', { d: line, class: 'wave-line' });

  // The peak, and where a sound lands if it waits for the peak to show.
  add(svg, 'line', { x1: x(0), x2: x(0), y1: 4, y2: bottom, class: 'peak-line' });
  const waitX = x(game.review.waitMs), room = right - waitX;
  add(svg, 'line', { x1: waitX, x2: waitX, y1: 4, y2: bottom, class: 'turn-line' });
  const flip = room < 56; // no space for the label on the right
  add(svg, 'text', { x: waitX + (flip ? -7 : 7), y: 14, 'text-anchor': flip ? 'end' : 'start', class: 'turn-text' }, room > 118 ? 'if you wait to see it' : 'if you wait');

  const dots = [];
  rows.forEach((row, r) => {
    const top = firstRow + r * (size.row + size.name), band = top + size.name;
    const baseline = above ? top + 20 : top + size.row / 2 - 4;
    add(svg, 'circle', { cx: 6, cy: baseline - 5, r: 5, class: row.key });
    const name = add(svg, 'text', { x: 18, y: baseline, class: 'row-name' }, row.name);
    const [score, miss] = rowNote(row.summary).split(', ');
    add(name, 'tspan', { dx: 8, class: 'row-note' }, above && miss ? `${score}, ${miss}` : score);
    if (!above && miss) add(svg, 'text', { x: 18, y: baseline + 19, class: 'row-note' }, miss);

    if (r < rows.length - 1 || axis) add(svg, 'line', { x1: above ? 0 : left, x2: width, y1: band + size.row, y2: band + size.row, class: 'rule' });
    row.errors.forEach((error, i) => {
      if (error === null) return;
      const cx = x(Math.max(-range, Math.min(range, error)));
      const cy = band + 7 + (i / Math.max(1, row.errors.length - 1)) * (size.row - 14);
      const dot = add(svg, 'circle', { cx, cy, r: size.dot, class: `dot ${row.key}` });
      dot.style.setProperty('--wait', `${i * 45 + r * 120}ms`);
      dots.push({ cx, cy, node: dot, text: `${row.name}, wave ${i + 1}: ${timing(error)}` });
    });
  });

  if (axis) {
    for (const [ms, text] of [[-step, `${step} ms early`], [0, 'peak'], [step, `${step} ms late`]]) {
      add(svg, 'line', { x1: x(ms), x2: x(ms), y1: bottom, y2: bottom + 5, class: 'rule' });
      add(svg, 'text', { x: x(ms), y: bottom + 20, 'text-anchor': 'middle', class: 'tick' }, text);
    }
  }
  hover(host, svg, dots);
}

/** Point near a dot to read it. The same numbers are in the table below the chart. */
function hover(host, svg, dots) {
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  host.append(tip);
  let current = null;
  const show = (dot) => {
    if (current === dot) return;
    current?.node.classList.remove('lifted');
    current = dot;
    tip.hidden = !dot;
    if (!dot) return;
    dot.node.classList.add('lifted');
    tip.textContent = dot.text;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(host.clientWidth - half, dot.cx))}px`;
    tip.style.top = `${svg.getBoundingClientRect().top - host.getBoundingClientRect().top + dot.cy}px`;
  };
  const find = (e) => {
    const box = svg.getBoundingClientRect();
    const px = e.clientX - box.left, py = e.clientY - box.top;
    let best = null, nearest = 20;
    for (const dot of dots) {
      const d = Math.hypot(dot.cx - px, dot.cy - py);
      if (d < nearest) { nearest = d; best = dot; }
    }
    show(best);
  };
  svg.addEventListener('pointermove', find);
  svg.addEventListener('pointerdown', find);
  svg.addEventListener('pointerleave', () => show(null));
}

export function drawChart(host, games) {
  host.replaceChildren();
  host.dataset.panels = games.length;
  const range = reach(games);
  const boxes = games.map(() => {
    const box = document.createElement('div');
    box.className = 'panel';
    host.append(box);
    return box;
  });
  // Panels stacked on a phone share the time axis under the last one.
  const stacked = boxes.length > 1 && boxes[1].offsetTop > boxes[0].offsetTop;
  games.forEach((game, i) => panel(boxes[i], game, { range, panels: games.length, axis: !stacked || i === games.length - 1 }));
}

export function fillTable(table, games) {
  const row = (cells, tag) => {
    const tr = document.createElement('tr');
    cells.forEach((text, i) => {
      const cell = document.createElement(i === 0 ? 'th' : tag);
      if (tag === 'th') cell.scope = 'col';
      else if (i === 0) cell.scope = 'row';
      cell.textContent = text;
      tr.append(cell);
    });
    return tr;
  };
  const head = document.createElement('thead'), body = document.createElement('tbody');
  head.append(row(['Wave', 'You', 'Predictor'], 'th'));
  for (const game of games) {
    if (games.length > 1) {
      const tr = document.createElement('tr'), th = document.createElement('th');
      th.colSpan = 3;
      th.className = 'group';
      th.scope = 'rowgroup';
      th.textContent = NAMES[game.sleeper];
      tr.append(th);
      body.append(tr);
    }
    game.you.forEach((e, i) => body.append(row([String(i + 1), timing(e), timing(game.predictor[i])], 'td')));
  }
  table.replaceChildren(head, body);
}
