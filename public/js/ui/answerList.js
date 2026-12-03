/**
 * The drop-down list of every answer to a finished daily question.
 * Nothing is put on the page until the player opens it.
 */
import { TIERS } from '../data/buddies.js';

const LABELS = {
  plankton: 'Common',
  schooler: 'Schooler',
  rare: 'Rare',
  'deep-cut': 'Deep cut',
  krillion: 'One in an Anillion'
};

const make = (tag, className, text) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
};

function fill(panel, question, mine) {
  for (const tier of TIERS) {
    const answers = LABELS[tier.id] ? question.answers.filter((a) => a.depth === tier.max) : [];
    if (!answers.length) continue;
    const group = make('div', 'answer-group');
    group.style.setProperty('--c', tier.color);
    group.append(make('div', 'answer-group-title', `${LABELS[tier.id]} · ${tier.name} · ${tier.max.toLocaleString()}m (${answers.length})`));
    const pills = make('div', 'all-answers-pills');
    for (const a of answers) {
      const own = a.canonical === mine;
      pills.append(make('span', own ? 'ans-pill mine' : 'ans-pill', own ? `${a.canonical} (your pick)` : a.canonical));
    }
    group.append(pills);
    panel.append(group);
  }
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
