import { QUESTIONS } from '../data/questions.js';
import { getTierForDepth } from '../data/buddies.js';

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
    // Handle common Hepburn/Kunrei Romaji vowel variants (ou -> o, uu -> u, oh -> o)
    s = s.replace(/ou/g, 'o').replace(/uu/g, 'u');
  }
  return s;
}

function stripParenthetical(str) {
  return str.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = new Array(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = temp;
    }
  }
  return dp[n];
}

function getCandidateStrings(answer) {
  const list = [];
  const base = stripParenthetical(answer.canonical);
  if (base) list.push(base);
  // Also split slash alternatives if canonical uses " / "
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

/**
 * Match a player's typed answer against a curated question.
 */
export function matchAnswer(question, rawInput) {
  const norm = normalizeText(rawInput, false);
  const normRomaji = normalizeText(rawInput, true);

  if (!norm || !question || !Array.isArray(question.answers)) {
    return {
      matched: false,
      answer: null,
      depth: 0,
      pct: 0,
      tier: getTierForDepth(0),
      matchType: 'miss'
    };
  }

  // Pass 1: Exact normalized match (including Romaji vowel equivalence)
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
          matchType: 'exact'
        };
      }
    }
  }

  // Pass 2: Safe typo-tolerant fuzzy match for inputs >= 5 chars
  if (norm.length >= 5) {
    let best = null;
    let bestDist = Infinity;

    for (const ans of question.answers) {
      const candidates = getCandidateStrings(ans);
      for (const c of candidates) {
        const cn = normalizeText(c, false);
        if (cn.length < 5) continue;
        const maxAllowed = cn.length >= 10 && norm.length >= 10 ? 2 : 1;
        if (Math.abs(cn.length - norm.length) > maxAllowed) continue;
        // Require matching first character for 1-char typos on shorter words (< 8) to avoid false hits
        if (cn.length < 8 && cn[0] !== norm[0]) continue;

        const d = levenshtein(norm, cn);
        if (d <= maxAllowed && d < bestDist) {
          bestDist = d;
          best = ans;
        }
      }
    }

    if (best) {
      return {
        matched: true,
        answer: best,
        depth: best.depth,
        pct: best.pct,
        tier: getTierForDepth(best.depth),
        matchType: 'fuzzy'
      };
    }
  }

  return {
    matched: false,
    answer: null,
    depth: 0,
    pct: 0,
    tier: getTierForDepth(0),
    matchType: 'miss'
  };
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

export function getQuestionsForSeed(seedStr, pack = 'all', count = 7) {
  const pool =
    pack && pack !== 'all'
      ? QUESTIONS.filter((q) => q.pack === pack)
      : QUESTIONS.slice();

  const rng = mulberry32(hashString(String(seedStr)));
  const arr = pool.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, Math.min(count, arr.length));
}

export function getDailyQuestions(dateStr = getTodayDateStr(), count = 7) {
  return getQuestionsForSeed(`anikrillion-daily-${dateStr}`, 'all', count);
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

export function decodeChallenge(token) {
  try {
    let b64 = token.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const json = new TextDecoder().decode(bytes);
    const data = JSON.parse(json);
    if (!data || !data.seed || !Array.isArray(data.results)) return null;
    return data;
  } catch {
    return null;
  }
}
