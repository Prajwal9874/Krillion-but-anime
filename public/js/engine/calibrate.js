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

// ---- Scoring, as in Krillion: 65% how famous the answer is overall, 35% where it ranks in this question.
// That gives four tiers. One answer per question is worth 1000, and the referee can call an answer too clever.
export const TIER_DEPTHS = [100, 150, 300, 600, 850, 1000];
export const TOO_CLEVER_DEPTH = 150;
const RARITY_DEPTHS = [100, 300, 600, 850];
const TOP_DEPTH = 1000;
const TIER_ENDS = [0.14, 0.28, 0.66];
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

export function depthForRarity(rarity) {
  const i = TIER_ENDS.findIndex((end) => rarity < end);
  return RARITY_DEPTHS[i === -1 ? RARITY_DEPTHS.length - 1 : i];
}

/** `size` is the list's length: coming last on a short list says little. */
export function scoreDepth(pop, rank, entityType, size = 20) {
  return depthForRarity(FAME_SHARE * obscurity(pop, entityType) + (1 - FAME_SHARE) * rank * Math.min(1, size / 20));
}

/** Names, techniques and the like have no AniList fame: those are ranked inside the question only. */
export const hasFame = (answers, entityType) => Boolean(FAME_SCALE[entityType]) && answers.some((a) => a.entityId);

/** How loved something is for its size. A small cult favourite beats something merely unknown. */
export const funFactor = (favourites, popularity) => round2(Math.log1p(favourites || 0) - Math.log1p(popularity || 0));

/**
 * Short lists (the nine Titans, the Straw Hats) are known as a set, so last place on one is not rare.
 * Answers we have no fame data for (techniques, groups, songs) only have a guessed order, so they stop at 600.
 */
function depthCap(list, entry, fameKnown) {
  if (fameKnown) return !entry.entityId || list.length < 12 ? 600 : 850;
  return list.length < 12 ? 300 : 600;
}

/** Only a list with enough really rare answers, and real fame data, has a 1000m one. */
const MIN_DEEP_CUTS = 4;
function canHaveTop(list) {
  const linked = list.filter((a) => a.entityId).length;
  return list.length >= (linked === list.length ? 15 : 20) && linked >= list.length * 0.7;
}

/**
 * The one 1000m answer: the best-loved of the rarest group. Its best-known quarter (hits that AniList users
 * happen to skip) and least-known quarter (too few votes to trust) are left out. Without votes, the rarest.
 */
function pickTop(list) {
  if (list.some((a) => a.set && a.depth === TOP_DEPTH)) return; // already picked by hand
  const deepest = Math.max(...list.map((a) => a.depth));
  if (!canHaveTop(list) || deepest < RARITY_DEPTHS[RARITY_DEPTHS.length - 1]) return;
  const rare = list.filter((a) => a.depth === deepest && !a.set);
  if (rare.length < MIN_DEEP_CUTS) return;
  const voted = rare.filter((a) => a.entityId && Number.isFinite(a.fun));
  const quarter = Math.floor(voted.length / 4);
  const loved = voted.slice(quarter, voted.length - quarter);
  const best = loved.length ? loved.reduce((x, y) => (y.fun > x.fun ? y : x)) : rare[rare.length - 1];
  best.depth = TOP_DEPTH;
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
 * Calibrate depth (one of TIER_DEPTHS) and softmax pct (sum = 100.00) over a question's answer pool.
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
        fun: item.fun,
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
  let popsDone = 0;
  const scored = sorted.map((entry, idx) => {
    // Equally famous answers share a rank, so they share a score
    while (popsDone < idx && round2(sorted[popsDone].pop) > round2(entry.pop)) popsDone += 1;
    const rank = n > 1 ? popsDone / (n - 1) : 0;
    const normLogGap = maxPop > minPop ? (entry.pop - minPop) / (maxPop - minPop) : 0.5;
    const rawDepth = fameKnown
      ? scoreDepth(round2(entry.pop), rank, entityType, n)
      : depthForRarity(0.6 * (1 - normLogGap) + 0.4 * rank);
    const depth = entry.fixedDepth ?? Math.min(rawDepth, depthCap(sorted, entry, fameKnown));
    const pct = floorBps[idx] / 100;
    return {
      canonical: entry.canonical,
      aliases: entry.aliases,
      depth,
      pct,
      pop: round2(entry.pop),
      ...(entry.entityId ? { entityId: entry.entityId } : {}),
      ...(entry.fixedDepth ? { set: true } : {}),
      ...(Number.isFinite(entry.fun) ? { fun: entry.fun } : {})
    };
  });
  pickTop(scored);
  for (const a of scored) delete a.fun;
  return scored;
}
