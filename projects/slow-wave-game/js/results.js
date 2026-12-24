// Fills the results sheet for one finished round, or for both.
import { drawChart, fillTable } from './chart.js';
import { TAKEAWAY, comparison, headline, lesson } from './words.js';

const $ = (id) => document.getElementById(id);

/** games: the young sleeper's round, then the older one's once it has been played. */
export function showResults(games) {
  const last = games.at(-1), final = games.length === 2;
  const sheet = $('result');
  sheet.hidden = false;
  sheet.scrollTop = 0;
  sheet.toggleAttribute('data-final', final);
  $('headline').textContent = final ? TAKEAWAY : headline(last.review);
  $('lesson').textContent = final ? comparison(games[0].review, last.review) : lesson(last.review, last.you);
  $('next').textContent = final ? 'Play again' : 'Next: an older sleeper';
  showNumbers(false);
  drawChart($('chart'), games);
  fillTable($('numbers'), games);
}

function showNumbers(open) {
  $('numbers').hidden = !open;
  $('numbers-open').setAttribute('aria-expanded', open);
}

$('numbers-open').addEventListener('click', () => {
  showNumbers($('numbers').hidden);
  $('numbers').scrollIntoView({ block: 'nearest' });
});
