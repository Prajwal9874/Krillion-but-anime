/**
 * Text cleanup and rarity scoring, shared by the question builder and the game.
 */

export function normalizeAlias(input) {
  if (!input || typeof input !== 'string') return '';
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[&+]/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripParenthetical(str) {
  return String(str || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
}

// ---- Scoring: 65% how famous the answer is overall, 35% where it ranks in this question.
// Together that is a rarity from 0 to 1, and the score climbs with it in small steps, so nearly equal answers
// score nearly the same. The first stretch is almost flat, so obvious answers stay near 100, and it climbs fast after
// that. The rarest tenth of a long list is worth 1000.
const CURVE = [[0, 100], [0.08, 130], [0.2, 450], [0.35, 700], [0.6, 850], [1, 950]];
const STEP = 10;
const FULL = 950; // the most an answer can get without being in the rarest tenth
export const TOP_DEPTH = 1000;
export const TOO_CLEVER_DEPTH = 150;
/** Below this, nearly everybody who watches anime knows the answer. */
export const FAMOUS_BELOW = 280;
const FAME_SHARE = 0.65;
// Fixed ends of the fame scale (famous = as known as the top 150 characters / 60 anime; obscure = about the
// bottom third of characters / bottom 100 anime). Fixed, so adding data never moves everybody's score.
const FAME_SCALE = { character: { famous: 10.3, obscure: 5.8 }, anime: { famous: 13.07, obscure: 10.72 } };

const clamp01 = (n) => Math.max(0, Math.min(1, n));
const round2 = (n) => Math.round(n * 100) / 100;

/** 0 = everybody knows it, 1 = hardly anybody does. Null when this kind of answer has no fame data. */
export function obscurity(pop, entityType) {
  const scale = FAME_SCALE[entityType];
  return scale && Number.isFinite(pop) ? clamp01((scale.famous - pop) / (scale.famous - scale.obscure)) : null;
}

/** Share of the question's other answers that are more famous (0 = most famous one here). */
export function rankShare(pops, pop, inList = true) {
  const others = inList ? pops.length - 1 : pops.length;
  return others > 0 ? clamp01(pops.filter((p) => p > pop).length / others) : 0;
}

/**
 * Short lists (the nine Titans, the Straw Hats) are known as a set, so last place on one is not rare.
 * Answers we have no fame data for (techniques, groups, songs) only have a guessed order, so they stop at 600.
 */
function mostFor(size, fameKnown) {
  if (fameKnown) return size >= 12 ? FULL : 600;
  return size < 12 ? 300 : 600;
}
const GUESSED_MOST = 600;

function depthForRarity(rarity, most) {
  const i = Math.max(1, CURVE.findIndex(([end]) => rarity <= end));
  const [[r0, d0], [r1, d1]] = [CURVE[i - 1], CURVE[i]];
  const depth = d0 + ((d1 - d0) * (rarity - r0)) / (r1 - r0);
  // A lower limit squeezes the whole list, so its rarest answers don't all end up tied
  const floor = CURVE[0][1];
  return Math.round((floor + ((depth - floor) * (most - floor)) / (FULL - floor)) / STEP) * STEP;
}

/**
 * The score for an answer this famous. `pops` is the question's list; `rank` is where the answer comes in it.
 * `linked` is false when its fame is a guess.
 */
export function scoreDepth({ pop, rank, pops, entityType, fameKnown, linked = true }) {
  const size = pops.length;
  const most = mostFor(size, fameKnown);
  if (fameKnown) {
    // Coming last on a short list says little
    const depth = depthForRarity(FAME_SHARE * obscurity(pop, entityType) + (1 - FAME_SHARE) * rank * Math.min(1, size / 20), most);
    return linked ? depth : Math.min(GUESSED_MOST, depth);
  }
  const hi = Math.max(...pops);
  const lo = Math.min(...pops);
  const gap = hi > lo ? clamp01((pop - lo) / (hi - lo)) : 0.5;
  return depthForRarity(0.6 * (1 - gap) + 0.4 * rank, most);
}

/** Names, techniques and the like have no AniList fame: those are ranked inside the question only. */
export const hasFame = (answers, entityType) => Boolean(FAME_SCALE[entityType]) && answers.some((a) => a.entityId);

/** Only a long list with real fame data and enough really rare answers has 1000m ones. */
const RARE = 870;
const MIN_RARE = 4;
function canHaveTop(list) {
  const linked = list.filter((a) => a.entityId).length;
  return list.length >= (linked === list.length ? 15 : 20) && linked >= list.length * 0.7 && list.filter((a) => a.depth >= RARE).length >= MIN_RARE;
}

/** The rarest tenth of the list (sorted, most famous first) is worth 1000. Equally rare answers are in or out together. */
function markTop(list) {
  if (!canHaveTop(list)) return;
  const line = list[list.length - Math.floor(list.length / 10)].pop;
  for (const a of list) if (a.pop <= line && a.depth >= RARE && a.entityId && !a.set) a.depth = TOP_DEPTH;
}

/** One line telling the player why they got this score. */
export function explainScore(question, pop, inList = true) {
  const pops = (question.answers || []).map((a) => a.pop).filter(Number.isFinite);
  if (!Number.isFinite(pop) || pops.length < 2) return '';
  const rank = Math.round(rankShare(pops, pop, inList) * 100);
  const place = rank < 50 ? `More famous than ${Math.min(99, 100 - rank)}% of answers here.` : `Rarer than ${Math.min(99, rank)}% of answers here.`;
  if (!hasFame(question.answers, question.entityType)) return place;
  const o = obscurity(pop, question.entityType);
  const fame = o < 0.2 ? 'Famous everywhere.' : o < 0.4 ? 'Well known.' : o < 0.6 ? 'Fans know this one.' : o < 0.82 ? 'Few people know this one.' : 'Very obscure.';
  return `${fame} ${place}`;
}

/**
 * Calibrate depth (100 to 1000, in tens) and softmax pct (sum = 100.00) over a question's answer pool.
 * Uses largest-remainder rounding to 2 decimal places so pools of any size (>100 or <10)
 * always sum strictly to 100.00% without distorting top entries.
 */
export function calibratePool(rawCandidates, questionId, warnings = [], entityType = null) {
  if (!Array.isArray(rawCandidates) || rawCandidates.length === 0) {
    return [];
  }

  // 1. Deduplicate identical canonical entries (keep highest pop, merge aliases)
  const byCanon = new Map();
  for (const item of rawCandidates) {
    const key = normalizeAlias(item.canonical);
    if (!key) continue;
    if (!byCanon.has(key)) {
      byCanon.set(key, {
        canonical: item.canonical,
        aliases: new Set((item.aliases || []).map(normalizeAlias).filter(Boolean)),
        pop: Number(item.pop) || 0,
        fixedDepth: item.fixedDepth,
        entityId: item.entityId ?? null
      });
    } else {
      const cur = byCanon.get(key);
      cur.pop = Math.max(cur.pop, Number(item.pop) || 0);
      for (const al of item.aliases || []) {
        const n = normalizeAlias(al);
        if (n) cur.aliases.add(n);
      }
    }
  }

  // 2. Sort descending by pop (most popular / obvious first)
  const sorted = Array.from(byCanon.values()).sort((a, b) => b.pop - a.pop);

  // 3. Detect & resolve duplicate aliases pointing to different canonical answers
  const claimedAliases = new Map(); // alias -> canonical
  // An entry's own full name always belongs to it, even if something more popular lists it as an alias
  for (const entry of sorted) {
    const own = normalizeAlias(stripParenthetical(entry.canonical));
    // ...but a one-word character name ("Karma") goes to whoever is most famous for it
    if (entityType === 'character' && !own.includes(' ')) continue;
    if (own && !claimedAliases.has(own)) claimedAliases.set(own, entry.canonical);
  }
  for (const entry of sorted) {
    const baseNorm = normalizeAlias(stripParenthetical(entry.canonical));
    if (baseNorm) entry.aliases.add(baseNorm);

    const resolved = [];
    for (const al of entry.aliases) {
      if (claimedAliases.has(al)) {
        const owner = claimedAliases.get(al);
        if (owner !== entry.canonical) {
          warnings.push(
            `[${questionId}] Alias "${al}" collided between "${owner}" and "${entry.canonical}" — kept on "${owner}".`
          );
          continue;
        }
      }
      claimedAliases.set(al, entry.canonical);
      resolved.push(al);
    }
    if (resolved.length === 0 && baseNorm) {
      resolved.push(baseNorm);
    }
    entry.aliases = resolved;
  }

  const n = sorted.length;
  const maxPop = sorted[0].pop;
  const minPop = sorted[n - 1].pop;

  // 4. Softmax weights + Hamilton (largest-remainder) rounding in basis points (10000 = 100.00%)
  const temp = 1.15;
  const expWeights = sorted.map((e) => Math.exp(temp * (e.pop - maxPop)));
  const expSum = expWeights.reduce((acc, v) => acc + v, 0) || 1;

  const exactBps = expWeights.map((w) => (w / expSum) * 10000);
  const floorBps = exactBps.map((bp) => Math.floor(bp));
  let remainingBps = 10000 - floorBps.reduce((a, b) => a + b, 0);

  const remainders = exactBps.map((bp, idx) => ({
    idx,
    frac: bp - floorBps[idx]
  }));
  remainders.sort((a, b) => b.frac - a.frac || a.idx - b.idx);

  for (let i = 0; i < remainingBps; i++) {
    floorBps[remainders[i % n].idx] += 1;
  }

  const fameKnown = hasFame(sorted, entityType);
  const pops = sorted.map((e) => round2(e.pop));
  let popsDone = 0;
  const scored = sorted.map((entry, idx) => {
    // Equally famous answers share a rank, so they share a score
    while (popsDone < idx && pops[popsDone] > pops[idx]) popsDone += 1;
    const rank = n > 1 ? popsDone / (n - 1) : 0;
    const depth = entry.fixedDepth ?? scoreDepth({ pop: pops[idx], rank, pops, entityType, fameKnown, linked: Boolean(entry.entityId) });
    const pct = floorBps[idx] / 100;
    return {
      canonical: entry.canonical,
      aliases: entry.aliases,
      depth,
      pct,
      pop: pops[idx],
      ...(entry.entityId ? { entityId: entry.entityId } : {}),
      ...(entry.fixedDepth ? { set: true } : {})
    };
  });
  markTop(scored);
  return scored;
}
