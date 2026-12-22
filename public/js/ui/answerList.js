/**
 * Answers to look back on after a dive: three examples per question, and for dailies the full drop-down list.
 * Nothing in the full list is put on the page until the player opens it.
 */
import { TIERS, getTierForDepth } from '../data/buddies.js';

const LABELS = {
  plankton: 'Obvious',
  known: 'Well known',
  schooler: 'Less obvious',
  rare: 'Rare',
  'deep-cut': 'Very rare',
  krillion: 'One in an Anillion'
};

const make = (tag, className, text) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
};
const metres = (depth) => `${depth.toLocaleString()}m`;

/** Every answer, grouped by tier. */
export function groupAnswers(answers) {
  return TIERS.filter((t) => LABELS[t.id])
    .map((tier) => ({ tier, answers: answers.filter((a) => getTierForDepth(a.depth) === tier).sort((a, b) => a.depth - b.depth) }))
    .filter((g) => g.answers.length);
}

/**
 * Three answers the player could have given: the most famous one, one halfway, and one of the rarest
 * (the best known of those, so there is a chance they have heard of it). Never the one they gave.
 */
export function pickExamples(question, mine = null) {
  const others = question.answers.filter((a) => a.canonical !== mine).sort((a, b) => a.depth - b.depth);
  if (others.length < 3) return others;
  const first = others[0];
  const best = others.find((a) => a.depth === others[others.length - 1].depth && a !== first) || others[others.length - 1];
  const half = (first.depth + best.depth) / 2;
  const middle = others
    .filter((a) => a !== first && a !== best)
    .reduce((x, y) => (Math.abs(y.depth - half) < Math.abs(x.depth - half) ? y : x));
  return [first, middle, best];
}

function fill(panel, question, mine) {
  for (const { tier, answers } of groupAnswers(question.answers)) {
    const group = make('div', 'answer-group');
    group.style.setProperty('--c', tier.color);
    group.append(make('div', 'answer-group-title', `${LABELS[tier.id]} · ${tier.name} · ${tier.range} (${answers.length})`));
    const pills = make('div', 'all-answers-pills');
    for (const a of answers) {
      const own = a.canonical === mine;
      pills.append(make('span', own ? 'ans-pill mine' : 'ans-pill', `${a.canonical} ${metres(a.depth)}${own ? ' (your pick)' : ''}`));
    }
    group.append(pills);
    panel.append(group);
  }
}

/** Fills every `[data-examples]` in `root`. `lookUp` turns its value into { question, canonical }. */
export function setupExamples(root, lookUp) {
  root.querySelectorAll('[data-examples]').forEach((el) => {
    const { question, canonical } = lookUp(Number(el.dataset.examples)) || {};
    if (!question) return;
    el.append(make('span', 'examples-label', 'You could have said'));
    for (const a of pickExamples(question, canonical)) {
      const pill = make('span', 'ans-pill', a.canonical);
      pill.append(' ', make('b', '', metres(a.depth)));
      pill.style.setProperty('--c', getTierForDepth(a.depth).color);
      el.append(pill);
    }
  });
}

/** Wires up every `.reveal-btn` in `root`. Its data-reveal is the result's position. */
export function setupAnswerLists(root, results) {
  root.querySelectorAll('.reveal-btn').forEach((btn) => {
    const r = results[Number(btn.dataset.reveal)];
    const panel = document.getElementById(btn.getAttribute('aria-controls'));
    btn.onclick = () => {
      const open = panel.hidden;
      if (open && !panel.childElementCount) fill(panel, r.question, r.canonical);
      panel.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
    };
  });
}
