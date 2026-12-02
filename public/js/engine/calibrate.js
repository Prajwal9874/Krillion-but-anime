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

/**
 * Calibrate depth (1..1000) and softmax pct (sum = 100.00) over a question's answer pool.
 * Uses largest-remainder rounding to 2 decimal places so pools of any size (>100 or <10)
 * always sum strictly to 100.00% without distorting top entries.
 */
export function calibratePool(rawCandidates, questionId, warnings = []) {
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

  return sorted.map((entry, idx) => {
    const normLogGap = maxPop > minPop ? (entry.pop - minPop) / (maxPop - minPop) : 0.5;
    const rankPercentile = n > 1 ? idx / (n - 1) : 0;
    const rarity = 0.6 * (1 - normLogGap) + 0.4 * rankPercentile;
    const depth = Math.max(1, Math.min(1000, Math.round(50 + rarity * 950)));
    const pct = floorBps[idx] / 100;
    return {
      canonical: entry.canonical,
      aliases: entry.aliases,
      depth,
      pct,
      pop: Math.round(entry.pop * 100) / 100,
      ...(entry.entityId ? { entityId: entry.entityId } : {})
    };
  });
}
