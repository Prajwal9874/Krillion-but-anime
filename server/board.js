/**
 * The daily leaderboard. Everyone who can sign in is on it.
 * Players send their answers, never their score: the server scores them itself.
 */
import crypto from 'node:crypto';
import { DIVE_BUDDIES } from '../public/js/data/buddies.js';
import { getDailyQuestions, matchAnswer } from '../public/js/engine/matcher.js';
import { withTimeout } from './store.js';

const DAY_MS = 86400000;
const OLDEST_DAYS = 15; // the archive goes back 14 days
const MAX_PLAYERS = 200;
const SAVE_MS = 6000; // a sleeping database needs a moment

const fail = (status, message) => Object.assign(new Error(message), { status });
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Players use their own calendar day, which can be one ahead of or behind the server's. */
function isOpenDay(day, now) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= utcDay(now - OLDEST_DAYS * DAY_MS) && day <= utcDay(now + DAY_MS);
}

export function createBoard({ store, getReferee = () => null, judgeAllowed = () => true, now = Date.now }) {
  const read = (day) => withTimeout(store.getScores(day), SAVE_MS);

  async function scoreRun(day, answers, who) {
    const questions = getDailyQuestions(day);
    if (answers.length !== questions.length || questions.some((q, i) => answers[i]?.questionId !== q.id)) {
      throw fail(400, 'That run had different questions, so it is not on the leaderboard.');
    }
    const results = [];
    for (const [i, q] of questions.entries()) {
      const typed = String(answers[i].answer || '').trim().slice(0, 80);
      let r = typed ? matchAnswer(q, typed) : null;
      if (typed && !r.matched) {
        // Not on the list, so the referee let it through during the dive. That ruling is normally saved.
        const referee = getReferee();
        r = referee?.cached(q, typed) || (referee && judgeAllowed(who) ? await referee.judge(q, typed) : null);
        if (!r) throw fail(503, 'The referee could not check an answer. Try again in a minute.');
      }
      results.push(r?.matched ? { canonical: r.canonical || r.answer.canonical, depth: r.depth } : { canonical: null, depth: 0 });
    }
    return results;
  }

  /**
   * The board for one day. With `answers`, adds this player's run first. Only their first run of a day counts.
   * `key` is a secret only this player's browser knows, so nobody can post as somebody else.
   */
  return async function board({ day, key, nickname, buddyId, answers }, who) {
    if (!isOpenDay(String(day), now())) throw fail(400, 'There is no leaderboard for that day.');
    if (!/^[\w-]{16,64}$/.test(String(key || ''))) throw fail(400, 'Missing player key.');
    const id = crypto.createHash('sha256').update(key).digest('hex').slice(0, 32);
    const buddy = DIVE_BUDDIES.some((b) => b.id === buddyId) ? buddyId : DIVE_BUDDIES[0].id;

    let rows = await read(day);
    const mine = rows.find((r) => r.id === id);
    let next = null;
    if (mine) {
      if (nickname && (mine.nickname !== nickname || mine.buddyId !== buddy)) next = { ...mine, nickname, buddyId: buddy };
    } else if (Array.isArray(answers)) {
      if (rows.length >= MAX_PLAYERS) throw fail(409, 'The leaderboard is full today.');
      const results = await scoreRun(day, answers, who);
      next = { id, nickname, buddyId: buddy, total: results.reduce((sum, r) => sum + r.depth, 0), results, at: now() };
    }
    if (next) {
      await withTimeout(store.putScore(day, next), SAVE_MS);
      rows = await read(day);
    }

    const finished = rows.some((r) => r.id === id);
    return {
      day,
      finished,
      rows: rows
        .sort((a, b) => b.total - a.total || a.at - b.at)
        .map((r) => ({
          nickname: r.nickname,
          buddyId: r.buddyId,
          total: r.total,
          you: r.id === id,
          rank: 1 + rows.filter((x) => x.total > r.total).length,
          // Answers would give the game away to anyone who hasn't played yet
          results: finished ? r.results : null
        }))
    };
  };
}
