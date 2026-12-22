import { PACKS, QUESTIONS } from '../data/questions.js';
import { DAILIES } from '../data/dailies.js';
import { getTierForDepth } from '../data/buddies.js';
import { TOP_DEPTH, explainScore } from './calibrate.js';

/**
 * Normalize text for resilient anime title / character matching.
 */
export function normalizeText(input, collapseRomaji = false) {
  if (!input || typeof input !== 'string') return '';
  let s = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[&+]/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip leading English articles so "Promised Neverland" matches "The Promised Neverland"
  s = s.replace(/^(the|a|an)\s+/i, '').trim();

  if (collapseRomaji) {
    // Handle common Hepburn/Kunrei Romaji vowel variants (ou -> o, uu -> u)
    s = s.replace(/ou/g, 'o').replace(/uu/g, 'u');
  }
  return s;
}

/**
 * Collapse exact double-letter slips (count === 2) in Pass 2 only,
 * leaving 3+ repeated characters (e.g. "narutoooo") untouched.
 */
function collapseDoubleLetterSlips(s) {
  return s.replace(/([a-z])\1+/g, (match, ch) => (match.length === 2 ? ch : match));
}

function stripParenthetical(str) {
  return str.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Optimal String Alignment (Damerau-Levenshtein OSA) distance.
 * Adjacent transpositions count as 1 edit instead of 2.
 */
export function damerauLevenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = val;
    }
  }
  return dp[m][n];
}

/**
 * Character multiset Dice similarity: 2 * |A ∩ B| / (|A| + |B|).
 * Tolerates adjacent transpositions while rejecting random gibberish.
 */
function charMultisetOverlap(a, b) {
  const sa = a.replace(/\s+/g, '');
  const sb = b.replace(/\s+/g, '');
  if (!sa.length || !sb.length) return 0;

  const counts = new Map();
  for (const ch of sa) counts.set(ch, (counts.get(ch) || 0) + 1);

  let shared = 0;
  for (const ch of sb) {
    const c = counts.get(ch) || 0;
    if (c > 0) {
      shared += 1;
      counts.set(ch, c - 1);
    }
  }
  return (2 * shared) / (sa.length + sb.length);
}

function passesFirstCharGuard(a, b) {
  if (Math.min(a.length, b.length) >= 9) return true;
  if (a[0] === b[0]) return true;
  return a.length >= 2 && b.length >= 2 && a[0] === b[1] && a[1] === b[0];
}

function getFuzzyThresholds(maxLen) {
  if (maxLen <= 7) return { maxEdits: 1, minSimilarity: 0.80 };
  if (maxLen <= 13) return { maxEdits: 2, minSimilarity: 0.82 };
  return { maxEdits: 3, minSimilarity: 0.84 };
}

function resolveUniqueBestMatch(bestByAnswer) {
  if (bestByAnswer.size === 0) return { status: 'none', match: null };
  const ranked = Array.from(bestByAnswer.values()).sort(
    (a, b) => a.dist - b.dist || b.similarity - a.similarity
  );
  if (ranked.length >= 2) {
    const [first, second] = ranked;
    if (first.dist === second.dist && Math.abs(first.similarity - second.similarity) <= 0.02) {
      return { status: 'ambiguous', match: null };
    }
  }
  return { status: 'matched', match: ranked[0] };
}

function getCandidateStrings(answer) {
  const list = [];
  const base = stripParenthetical(answer.canonical);
  if (base) list.push(base);
  if (base !== answer.canonical) list.push(answer.canonical); // typed with its show in brackets
  for (const part of base.split('/')) {
    const p = part.trim();
    if (p) list.push(p);
  }
  if (Array.isArray(answer.aliases)) {
    for (const al of answer.aliases) {
      if (al) list.push(al);
    }
  }
  return list;
}

function whyScore(question, ans) {
  if (ans.set) return 'Score picked by hand.';
  return `${ans.depth === TOP_DEPTH ? 'One of the rarest answers here! ' : ''}${explainScore(question, ans.pop)}`;
}

function makeMiss() {
  return {
    matched: false,
    answer: null,
    depth: 0,
    pct: 0,
    why: '',
    tier: getTierForDepth(0),
    matchType: 'miss',
    autoCorrected: false
  };
}

// "Haikyuu season 3" scores the same as "Haikyuu"
const SEASON = / ((the )?final season|season \d+|s\d+|\d+(st|nd|rd|th) season)( part \d+)?$/;

export function matchAnswer(question, rawInput) {
  const found = matchExactInput(question, rawInput);
  if (found.matched || question?.entityType !== 'anime') return found;
  const typed = normalizeText(rawInput);
  const show = typed.replace(SEASON, '');
  return show && show !== typed ? matchExactInput(question, show) : found;
}

/**
 * Match a player's typed answer against a question with strict anti-guessing
 * and Damerau-Levenshtein (OSA) autocorrection.
 */
function matchExactInput(question, rawInput) {
  const norm = normalizeText(rawInput, false);
  const normRomaji = normalizeText(rawInput, true);

  if (!norm || !question || !Array.isArray(question.answers)) {
    return makeMiss();
  }

  const normNoSpace = norm.replace(/\s+/g, '');
  const normRomajiNoSpace = normRomaji.replace(/\s+/g, '');

  let spacingMatch = null; // only used if nothing matches with its spaces intact

  // Pass 1: Exact normalized match (including Romaji vowel equivalence & space-stripped >= 6 chars)
  for (const ans of question.answers) {
    const candidates = getCandidateStrings(ans);
    for (const c of candidates) {
      const cn = normalizeText(c, false);
      const cr = normalizeText(c, true);
      if ((cn && cn === norm) || (cr && cr === normRomaji)) {
        return {
          matched: true,
          answer: ans,
          depth: ans.depth,
          pct: ans.pct,
          tier: getTierForDepth(ans.depth),
          why: whyScore(question, ans),
          matchType: 'exact',
          autoCorrected: false
        };
      }
      const cnNoSpace = cn.replace(/\s+/g, '');
      const crNoSpace = cr.replace(/\s+/g, '');
      if (
        (normNoSpace.length >= 6 && cnNoSpace.length >= 6 && normNoSpace === cnNoSpace) ||
        (normRomajiNoSpace.length >= 6 && crNoSpace.length >= 6 && normRomajiNoSpace === crNoSpace)
      ) {
        spacingMatch ||= {
          matched: true,
          answer: ans,
          depth: ans.depth,
          pct: ans.pct,
          tier: getTierForDepth(ans.depth),
          why: whyScore(question, ans),
          matchType: 'exact',
          autoCorrected: false
        };
      }
    }
  }

  if (spacingMatch) return spacingMatch;

  // Pass 2: Safe Damerau-Levenshtein fuzzy match (strictly protects <= 4 char names)
  if (normRomaji.length >= 5) {
    const normWords = normRomaji.split(' ').filter(Boolean);
    const normCollapsed = collapseDoubleLetterSlips(normRomaji);
    const bestByAnswer = new Map();

    for (const ans of question.answers) {
      const candidates = getCandidateStrings(ans);
      for (const c of candidates) {
        const cr = normalizeText(c, true);
        if (cr.length < 5) continue;

        // Multi-word anti-partial-guess check
        const crWords = cr.split(' ').filter(Boolean);
        if (crWords.length >= 2 && crWords.length - normWords.length > 1) continue;

        const maxLen = Math.max(normRomaji.length, cr.length);
        const { maxEdits, minSimilarity } = getFuzzyThresholds(maxLen);
        if (Math.abs(normRomaji.length - cr.length) > maxEdits) continue;
        if (!passesFirstCharGuard(normRomaji, cr)) continue;
        if (charMultisetOverlap(normRomaji, cr) < 0.65) continue;

        const crCollapsed = collapseDoubleLetterSlips(cr);
        const rawDist = damerauLevenshtein(normRomaji, cr);
        const collapsedDist = damerauLevenshtein(normCollapsed, crCollapsed);
        const dist = Math.min(rawDist, collapsedDist);
        const similarity = 1 - dist / maxLen;

        if (dist <= maxEdits && similarity >= minSimilarity) {
          const prev = bestByAnswer.get(ans);
          if (!prev || dist < prev.dist || (dist === prev.dist && similarity > prev.similarity)) {
            bestByAnswer.set(ans, { answer: ans, dist, similarity });
          }
        }
      }
    }

    const resolved = resolveUniqueBestMatch(bestByAnswer);
    if (resolved.status === 'ambiguous') {
      return makeMiss();
    }
    if (resolved.status === 'matched') {
      const ans = resolved.match.answer;
      return {
        matched: true,
        answer: ans,
        depth: ans.depth,
        pct: ans.pct,
        tier: getTierForDepth(ans.depth),
        why: whyScore(question, ans),
        matchType: 'fuzzy',
        autoCorrected: true
      };
    }

    // Space-collapsed 1-edit fallback (lengths >= 8, similarity >= 0.87)
    if (normRomajiNoSpace.length >= 8) {
      const bestNoSpace = new Map();
      const normNoSpaceCollapsed = collapseDoubleLetterSlips(normRomajiNoSpace);

      for (const ans of question.answers) {
        const candidates = getCandidateStrings(ans);
        for (const c of candidates) {
          const crNoSpace = normalizeText(c, true).replace(/\s+/g, '');
          if (crNoSpace.length < 8) continue;
          if (Math.abs(normRomajiNoSpace.length - crNoSpace.length) > 1) continue;
          if (!passesFirstCharGuard(normRomajiNoSpace, crNoSpace)) continue;
          if (charMultisetOverlap(normRomajiNoSpace, crNoSpace) < 0.65) continue;

          const maxLen = Math.max(normRomajiNoSpace.length, crNoSpace.length);
          const crNoSpaceCollapsed = collapseDoubleLetterSlips(crNoSpace);
          const dist = Math.min(
            damerauLevenshtein(normRomajiNoSpace, crNoSpace),
            damerauLevenshtein(normNoSpaceCollapsed, crNoSpaceCollapsed)
          );
          const similarity = 1 - dist / maxLen;

          if (dist <= 1 && similarity >= 0.87) {
            const prev = bestNoSpace.get(ans);
            if (!prev || dist < prev.dist || (dist === prev.dist && similarity > prev.similarity)) {
              bestNoSpace.set(ans, { answer: ans, dist, similarity });
            }
          }
        }
      }

      const resolvedFallback = resolveUniqueBestMatch(bestNoSpace);
      if (resolvedFallback.status === 'matched') {
        const ans = resolvedFallback.match.answer;
        return {
          matched: true,
          answer: ans,
          depth: ans.depth,
          pct: ans.pct,
          tier: getTierForDepth(ans.depth),
          why: whyScore(question, ans),
          matchType: 'fuzzy',
          autoCorrected: true
        };
      }
    }
  }

  return makeMiss();
}

/**
 * Deterministic PRNG for daily dives & shareable friend challenges.
 */
export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getTodayDateStr(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getArchiveDates(days = 14) {
  const dates = [];
  const base = new Date();
  for (let i = 0; i < days; i++) {
    const dt = new Date(base);
    dt.setDate(base.getDate() - i);
    dates.push(getTodayDateStr(dt));
  }
  return dates;
}

export function getDiveNumber(dateStr) {
  const epoch = new Date('2026-01-01T00:00:00');
  const cur = new Date(`${dateStr}T00:00:00`);
  const diff = Math.round((cur - epoch) / (1000 * 60 * 60 * 24));
  return Math.max(1, diff + 1);
}

// How often each kind of question comes up. Without this, the huge families would drown out the rest.
const FAMILY_WEIGHT = { hand: 3, theme: 2, cast: 1.5, twist: 3, genrePair: 1, voice: 0.5, letter: 1, studio: 0.7 };

// A dive is mostly simple, easy questions. See rules/difficulty.js for what counts as a twist.
const TWIST_EVERY = 7;
const MAX_MEDIUM = 2;
const HARD_DIVE_CHANCE = 0.15;

/**
 * Benched questions (year limits, or too few famous answers) are never picked for a new dive. They stay in the bank
 * because past dailies and challenge links still ask them.
 */
export const inPlay = (q) => !q.benched;

/**
 * Picks a dive's questions. Same seed and same `seen` list give the same questions.
 * `seen` is oldest first: unseen questions come first, then the ones seen longest ago.
 */
export function getQuestionsForSeed(seedStr, pack = 'all', count = 7, questionPool = QUESTIONS, seen = []) {
  const wanted = pack && pack !== 'all' ? questionPool.filter((q) => q.pack === pack) : questionPool.slice();
  const playable = wanted.filter(inPlay);
  const pool = playable.length >= count ? playable : wanted;
  const rng = mulberry32(hashString(String(seedStr)));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }

  const seenAt = new Map(seen.map((id, i) => [id, i]));
  const fresh = new Map(); // family -> unseen questions
  for (const q of pool) {
    if (seenAt.has(q.id)) continue;
    const fam = q.family || 'hand';
    if (!fresh.has(fam)) fresh.set(fam, []);
    fresh.get(fam).push(q);
  }
  const old = pool.filter((q) => seenAt.has(q.id)).sort((a, b) => seenAt.get(a.id) - seenAt.get(b.id));

  const picked = [];
  const topics = new Set();
  const weight = { ...FAMILY_WEIGHT };
  // All questions about a single show share one slot, so nobody is stuck on shows they haven't seen
  const topicOf = (q) => (q.oneShow ? 'one show' : q.topicGroup);
  const newTopic = (q) => !topicOf(q) || !topics.has(topicOf(q));
  const room = { medium: Math.min(MAX_MEDIUM, Math.ceil(count * 0.3)), hard: rng() < HARD_DIVE_CHANCE ? 1 : 0 };
  let twists = Math.max(1, Math.round(count / TWIST_EVERY));
  const fits = (q) => !q.level || q.level === 'easy' || room[q.level] > 0;
  const notHard = (q) => q.level !== 'hard';
  const allowed = (q) => (!q.twist || twists > 0) && !(q.oneShow && topics.has('one show'));
  const take = (list, q) => {
    list.splice(list.indexOf(q), 1);
    if (topicOf(q)) topics.add(topicOf(q));
    if (q.level in room) room[q.level] -= 1;
    if (q.twist) twists -= 1;
    picked.push(q);
    return true;
  };
  const takeFresh = (test) => {
    const open = [...fresh].filter(([, list]) => list.some(test));
    if (!open.length) return false;
    let roll = rng() * open.reduce((sum, [fam]) => sum + (weight[fam] ?? 1), 0);
    const [fam, list] = open.find(([name]) => (roll -= weight[name] ?? 1) < 0) || open[open.length - 1];
    weight[fam] = (weight[fam] ?? 1) / 2; // variety within one dive
    return take(list, list.find(test));
  };
  const takeOld = (test) => {
    const q = old.find(test);
    return Boolean(q) && take(old, q);
  };

  // Stick to the mix while it lasts, then allow more medium ones. A question seen long ago beats breaking the limits.
  const steps = [
    () => takeFresh((q) => allowed(q) && fits(q) && newTopic(q)),
    () => takeFresh((q) => allowed(q) && notHard(q) && newTopic(q)),
    () => takeOld((q) => allowed(q) && newTopic(q)),
    () => takeFresh((q) => allowed(q) && notHard(q)),
    () => takeOld(allowed),
    () => takeFresh(notHard),
    () => takeFresh(() => true),
    () => takeOld(() => true)
  ];
  while (picked.length < count && steps.some((step) => step()));
  return picked;
}

/** The questions with these ids, or null if any of them is gone. */
export function questionsByIds(ids) {
  const found = (Array.isArray(ids) ? ids : []).map((id) => QUESTIONS.find((q) => q.id === id));
  return found.length && found.every(Boolean) ? found : null;
}

/** The planned questions for a day (see scripts/plan-dailies.mjs). Days outside the plan are picked by date. */
export function getDailyQuestions(dateStr = getTodayDateStr(), count = 7) {
  const planned = DAILIES.days[Math.round((Date.parse(dateStr) - Date.parse(DAILIES.start)) / 86400000)];
  const questions = planned?.length === count ? questionsByIds(planned) : null;
  return questions || getQuestionsForSeed(`anikrillion-daily-${dateStr}`, 'all', count);
}

export function getSurfaceAndAbyss(question) {
  const sorted = question.answers.slice().sort((a, b) => a.depth - b.depth);
  return {
    surfaceTraps: sorted.slice(0, 3),
    abyssalGems: sorted.slice(-3).reverse(),
    allSorted: sorted
  };
}

/**
 * URL-safe base64 encode/decode for zero-backend Friend Challenge Links.
 */
export function encodeChallenge(payload) {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const num = (v, min, max, fallback) => (Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Anyone can write a challenge link, so keep only the fields we know, in the shape we expect. */
function cleanChallenge(data) {
  const seed = str(data?.seed, 200);
  if (!seed || !Array.isArray(data.results)) return null;
  const count = num(data.count, 1, 10, 7);
  return {
    challenger: str(data.challenger, 18).trim() || 'Diver',
    ...(typeof data.buddyId === 'string' ? { buddyId: str(data.buddyId, 40) } : {}),
    seed,
    ...(Array.isArray(data.q) ? { q: data.q.filter((id) => typeof id === 'string').slice(0, 10) } : {}),
    pack: Object.hasOwn(PACKS, data.pack) ? data.pack : 'all',
    count,
    timerSeconds: num(data.timerSeconds, 10, 120, 30),
    totalDepth: num(data.totalDepth, 0, count * 1000, 0),
    results: data.results.slice(0, 10).map((r) => ({ canonical: str(r?.canonical, 120) || '—', depth: num(r?.depth, 0, 1000, 0) }))
  };
}

export function decodeChallenge(token) {
  try {
    let b64 = token.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const json = new TextDecoder().decode(bytes);
    return cleanChallenge(JSON.parse(json));
  } catch {
    return null;
  }
}
