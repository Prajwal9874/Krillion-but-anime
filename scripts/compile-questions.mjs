import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PACKS, CURATED_QUESTIONS } from '../rules/curatedQuestions.js';
import { DYNAMIC_RULES, generateProceduralQuestions } from '../rules/dynamicQuestions.js';
import { normalizeAlias, stripParenthetical } from './lib/normalize.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function animePop(anime) {
  return Math.log1p(anime.popularity || 0);
}

function charPop(char) {
  return 0.7 * Math.log1p(char.favourites || 0) + 0.3 * Math.log1p(char.animePopularity || 0);
}

/**
 * Fallback popularity curve when a curated lore item has no AniList entity match.
 */
function fallbackPopFromRank(rank = 1, total = 20) {
  const r = Math.max(1, Number(rank) || 1);
  // Smooth log decay from ~12.8 down toward ~7.5
  const span = Math.max(8, total);
  const progress = Math.min(1, (r - 1) / span);
  return 12.8 - progress * 5.2;
}

/**
 * Build fast lookup indexes over entities.json for syncing curated questions.
 */
function buildEntityIndex(entities) {
  const animeById = new Map();
  const animeByAlias = new Map();
  for (const a of entities?.anime || []) {
    animeById.set(a.id, a);
    const keys = [a.canonical, a.titleEnglish, a.titleRomaji, ...(a.aliases || [])];
    for (const k of keys) {
      const norm = normalizeAlias(k);
      if (!norm) continue;
      const existing = animeByAlias.get(norm);
      if (!existing || (a.popularity || 0) > (existing.popularity || 0)) {
        animeByAlias.set(norm, a);
      }
    }
  }

  const charById = new Map();
  const charsByName = new Map();
  for (const c of entities?.characters || []) {
    charById.set(c.id, c);
    const keys = [c.name, ...(c.alternatives || [])];
    for (const k of keys) {
      const norm = normalizeAlias(k);
      if (!norm) continue;
      if (!charsByName.has(norm)) charsByName.set(norm, []);
      charsByName.get(norm).push(c);
    }
  }

  return { animeById, animeByAlias, charById, charsByName };
}

function findMatchingCharacter(ans, animeHint, idx) {
  if (ans.anilistId && idx.charById.has(ans.anilistId)) {
    return idx.charById.get(ans.anilistId);
  }
  const lookups = [ans.lookup, stripParenthetical(ans.canonical)].filter(Boolean);
  const hintNorm = animeHint ? normalizeAlias(animeHint) : '';

  for (const raw of lookups) {
    const norm = normalizeAlias(raw);
    const candidates = idx.charsByName.get(norm) || [];
    if (candidates.length === 0) continue;
    if (hintNorm) {
      const scoped = candidates.filter((c) =>
        normalizeAlias(c.primaryAnimeTitle || '').includes(hintNorm)
      );
      if (scoped.length > 0) {
        return scoped.slice().sort((a, b) => charPop(b) - charPop(a))[0];
      }
    }
    return candidates.slice().sort((a, b) => charPop(b) - charPop(a))[0];
  }
  return null;
}

function findMatchingAnime(ans, idx) {
  if (ans.anilistId && idx.animeById.has(ans.anilistId)) {
    return idx.animeById.get(ans.anilistId);
  }
  const lookups = [ans.lookup, stripParenthetical(ans.canonical), ...(ans.aliases || [])].filter(Boolean);
  for (const raw of lookups) {
    const norm = normalizeAlias(raw);
    if (idx.animeByAlias.has(norm)) {
      return idx.animeByAlias.get(norm);
    }
  }
  return null;
}

/**
 * Calibrate depth (1..1000) and softmax pct (sum = 100.0) over a question's answer pool.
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
        pop: Number(item.pop) || 0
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
    // Ensure entry keeps at least its own canonical normalized string if everything collided
    if (resolved.length === 0 && baseNorm) {
      resolved.push(baseNorm);
    }
    entry.aliases = resolved;
  }

  const n = sorted.length;
  const maxPop = sorted[0].pop;
  const minPop = sorted[n - 1].pop;

  // 4. Compute depth (50..1000) blending 60% normalized log-pop gap + 40% rank percentile
  //    and softmax pick share pct summing cleanly to 100.0%
  const temp = 1.15;
  const expWeights = sorted.map((e) => Math.exp(temp * (e.pop - maxPop)));
  const expSum = expWeights.reduce((acc, v) => acc + v, 0) || 1;

  const calibrated = sorted.map((entry, idx) => {
    const normLogGap = maxPop > minPop ? (entry.pop - minPop) / (maxPop - minPop) : 0.5;
    const rankPercentile = n > 1 ? idx / (n - 1) : 0;
    const rarity = 0.6 * (1 - normLogGap) + 0.4 * rankPercentile;
    const depth = Math.max(1, Math.min(1000, Math.round(50 + rarity * 950)));
    const rawPct = (expWeights[idx] / expSum) * 100;
    const pct = Math.max(0.01, Math.round(rawPct * 100) / 100);
    return {
      canonical: entry.canonical,
      aliases: entry.aliases,
      depth,
      pct
    };
  });

  // Adjust top entry by residual rounding delta so sum(pct) === 100.0
  const sum = calibrated.reduce((acc, a) => acc + a.pct, 0);
  const delta = Math.round((100 - sum) * 100) / 100;
  if (calibrated.length > 0) {
    calibrated[0].pct = Math.max(0.01, Math.round((calibrated[0].pct + delta) * 100) / 100);
  }

  return calibrated;
}

export function compileQuestions({
  entities = null,
  traits = null,
  curatedQuestions = CURATED_QUESTIONS,
  dynamicRules = DYNAMIC_RULES,
  strict = false,
  minDynamicAnswers = 15,
  minProceduralAnswers = 25
} = {}) {
  const warnings = [];
  const compiled = [];
  const seenIds = new Set();
  const idx = entities ? buildEntityIndex(entities) : null;

  // 1. Compile Curated Lore Questions (syncing with AniList entities when available)
  for (const q of curatedQuestions) {
    const candidates = q.answers.map((ans) => {
      let pop = fallbackPopFromRank(ans.manualRank, q.answers.length);
      const aliases = new Set(ans.aliases || []);

      if (idx && q.entityType === 'character') {
        const matched = findMatchingCharacter(ans, q.animeHint, idx);
        if (matched) {
          pop = charPop(matched);
          for (const al of matched.aliases || []) aliases.add(al);
        }
      } else if (idx && q.entityType === 'anime') {
        const matched = findMatchingAnime(ans, idx);
        if (matched) {
          pop = animePop(matched);
          for (const al of matched.aliases || []) aliases.add(al);
        }
      }

      return {
        canonical: ans.canonical,
        aliases: Array.from(aliases),
        pop
      };
    });

    const answers = calibratePool(candidates, q.id, warnings);
    if (answers.length === 0) {
      throw new Error(`Curated question ${q.id} compiled to 0 answers`);
    }
    seenIds.add(q.id);
    compiled.push({
      id: q.id,
      pack: q.pack,
      prompt: q.prompt,
      hint: q.hint,
      answers
    });
  }

  // 2. Compile Declarative Dynamic Rules
  if (entities) {
    for (const rule of dynamicRules) {
      if (seenIds.has(rule.id)) {
        warnings.push(`Skipping duplicate rule id: ${rule.id}`);
        continue;
      }
      const raw = rule.query(entities, traits) || [];
      const answers = calibratePool(raw, rule.id, warnings);

      if (answers.length < minDynamicAnswers) {
        const msg = `Dynamic rule "${rule.id}" produced only ${answers.length} answers (minimum ${minDynamicAnswers}).`;
        if (strict) {
          throw new Error(msg);
        }
        warnings.push(`⚠️ ${msg} Skipping from compiled output.`);
        continue;
      }

      seenIds.add(rule.id);
      compiled.push({
        id: rule.id,
        pack: rule.pack,
        prompt: rule.prompt,
        hint: rule.hint,
        answers
      });
    }

    // 3. Compile Procedural Compound Templates (>= 25 valid answers)
    const procedural = generateProceduralQuestions(entities, traits, minProceduralAnswers);
    for (const p of procedural) {
      if (seenIds.has(p.id)) continue;
      const answers = calibratePool(p.candidates, p.id, warnings);
      if (answers.length < minProceduralAnswers) continue;
      seenIds.add(p.id);
      compiled.push({
        id: p.id,
        pack: p.pack,
        prompt: p.prompt,
        hint: p.hint,
        answers
      });
    }
  }

  // 4. Final Automated Validation
  for (const q of compiled) {
    if (!q.answers || q.answers.length === 0) {
      throw new Error(`Validation failed: ${q.id} has 0 answers.`);
    }
    let pctSum = 0;
    for (const a of q.answers) {
      if (!Number.isInteger(a.depth) || a.depth < 1 || a.depth > 1000) {
        throw new Error(`Validation failed: ${q.id} "${a.canonical}" has out-of-range depth ${a.depth}`);
      }
      pctSum += a.pct;
    }
    if (pctSum < 99.5 || pctSum > 100.5) {
      throw new Error(`Validation failed: ${q.id} pct sum is ${pctSum.toFixed(2)}%`);
    }
  }

  return { questions: compiled, warnings };
}

export function formatQuestionsModule(packs, questions) {
  return [
    '/**',
    ' * AUTO-GENERATED by scripts/compile-questions.mjs — DO NOT EDIT DIRECTLY.',
    ` * Compiled at: ${new Date().toISOString()}`,
    ` * Total prompts: ${questions.length}`,
    ' */',
    '',
    `export const PACKS = ${JSON.stringify(packs, null, 2)};`,
    '',
    `export const QUESTIONS = ${JSON.stringify(questions, null, 2)};`,
    ''
  ].join('\n');
}

export function runBuild({
  rootDir = ROOT_DIR,
  outputPath = path.join(ROOT_DIR, 'public', 'js', 'data', 'questions.js'),
  strict = false,
  curatedOnly = false
} = {}) {
  const entitiesPath = path.join(rootDir, 'data', 'entities.json');
  const traitsPath = path.join(rootDir, 'data', 'traits.json');

  let entities = null;
  let traits = null;

  if (!curatedOnly) {
    if (!fs.existsSync(entitiesPath)) {
      throw new Error(
        'data/entities.json not found. Run "npm run fetch:anilist" first (or pass --curated-only).'
      );
    }
    entities = JSON.parse(fs.readFileSync(entitiesPath, 'utf8'));
    if (fs.existsSync(traitsPath)) {
      traits = JSON.parse(fs.readFileSync(traitsPath, 'utf8'));
    } else {
      console.warn('ℹ️ data/traits.json not found — using AniList metadata/description fallbacks for trait rules.');
    }
  }

  const { questions, warnings } = compileQuestions({
    entities,
    traits,
    strict
  });

  for (const w of warnings) {
    console.warn(`  ${w}`);
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, formatQuestionsModule(PACKS, questions), 'utf8');
  console.log(`✅ Compiled ${questions.length} questions to ${path.relative(rootDir, outputPath)}`);
  return { questions, warnings };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const args = new Set(process.argv.slice(2));
  runBuild({
    strict: args.has('--strict'),
    curatedOnly: args.has('--curated-only')
  });
}
