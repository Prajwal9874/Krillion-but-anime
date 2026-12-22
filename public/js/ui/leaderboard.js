/**
 * The daily leaderboard, on the home page and under a finished daily.
 */
import { getTierForDepth } from '../data/buddies.js';
import { loadSave, playerKey, DEFAULT_NICKNAME } from '../engine/storage.js';
import { faceImg } from './sprites.js';

const make = (tag, className, text) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
};
const metres = (n) => `${n.toLocaleString()}m`;

let mounted = null; // { el, dateStr, onRename }

async function fetchBoard(dateStr) {
  const save = loadSave();
  const run = save.dailyRecords[dateStr];
  const res = await fetch('/api/board', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      day: dateStr,
      key: playerKey(),
      nickname: save.nickname,
      buddyId: save.selectedBuddyId,
      // The server keeps the first run it gets, so sending it every time is safe and catches runs it missed
      answers: run?.results.map((r) => ({ questionId: r.questionId, answer: r.matched ? r.rawInput || r.canonical : '' }))
    })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'The leaderboard is not answering.');
  return data;
}

function rowEl(r) {
  const row = make(r.results ? 'details' : 'div', r.you ? 'board-row you' : 'board-row');
  const top = make(r.results ? 'summary' : 'div', 'board-top');
  top.append(make('span', 'board-rank', `#${r.rank}`));
  const face = make('span', 'board-face');
  face.innerHTML = faceImg(r.buddyId, 38);
  top.append(face);

  const who = make('div', 'board-who');
  who.append(make('strong', '', r.you ? `${r.nickname} (you)` : r.nickname));
  if (r.results) {
    const best = r.results.reduce((x, y) => (y.depth > x.depth ? y : x));
    who.append(make('small', '', best.canonical ? `Best: ${best.canonical}, ${metres(best.depth)}` : 'No answers landed'));
    const pips = make('span', 'board-pips');
    pips.setAttribute('aria-hidden', 'true');
    for (const x of r.results) {
      const pip = make('i');
      if (x.depth) pip.style.background = getTierForDepth(x.depth).color;
      pips.append(pip);
    }
    who.append(pips);
  }
  top.append(who, make('span', 'board-total', metres(r.total)));
  row.append(top);

  if (r.results) {
    const list = make('ol', 'board-answers');
    for (const x of r.results) {
      const li = make('li', '', x.canonical || 'No answer');
      const depth = make('b', '', metres(x.depth));
      depth.style.color = getTierForDepth(x.depth).color;
      li.append(' ', depth);
      list.append(li);
    }
    row.append(list);
  }
  return row;
}

function draw({ el, onRename }, board) {
  const parts = board.rows.map(rowEl);
  if (!parts.length) parts.push(make('p', 'muted-text', 'Nobody has finished this dive yet. Be the first.'));
  else if (!board.finished) parts.push(make('p', 'muted-text', 'Finish this dive to see what everyone answered.'));
  const me = board.rows.find((r) => r.you);
  if (me?.nickname === DEFAULT_NICKNAME) {
    const btn = make('button', 'link-btn', `You're listed as ${DEFAULT_NICKNAME}. Set your name`);
    btn.type = 'button';
    btn.onclick = onRename;
    parts.push(btn);
  }
  el.replaceChildren(...parts);
}

async function load(target, triesLeft = 1) {
  try {
    const board = await fetchBoard(target.dateStr);
    if (mounted === target && target.el.isConnected) draw(target, board);
  } catch (err) {
    if (mounted !== target || !target.el.isConnected) return;
    if (triesLeft > 0) {
      setTimeout(() => mounted === target && load(target, triesLeft - 1), 3000); // the database may be waking up
      return;
    }
    const again = make('button', 'link-btn', 'Try again');
    again.type = 'button';
    again.onclick = () => mountBoard(target.el, target.dateStr, target.onRename);
    target.el.replaceChildren(make('p', 'muted-text', `Couldn't load the leaderboard. ${err.message}`), again);
  }
}

/** Shows the board for a day in `el`. A run finished in this browser is added on the way. */
export function mountBoard(el, dateStr, onRename) {
  mounted = { el, dateStr, onRename };
  el.replaceChildren(make('p', 'muted-text', 'Loading…'));
  load(mounted);
}

/** After a new nickname or slayer. */
export function refreshBoard() {
  if (mounted?.el.isConnected) load(mounted);
}
