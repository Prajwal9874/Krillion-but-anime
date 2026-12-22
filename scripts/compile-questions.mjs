import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import { PACKS, CURATED_QUESTIONS } from '../rules/curatedQuestions.js';
import { SEED_ANSWERS } from '../rules/seedAnswers.js';
import { DYNAMIC_RULES, generateProceduralQuestions } from '../rules/dynamicQuestions.js';
import { createLevels, isVoice, markMix } from '../rules/difficulty.js';
import { hydrateQuestions } from '../public/js/engine/hydrate.js';
import { generateQuestions, packQuestions } from '../rules/generatedQuestions.js';
import { calibratePool } from '../public/js/engine/calibrate.js';
import { normalizeAlias, stripParenthetical } from './lib/normalize.mjs';

export { calibratePool };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function animePop(anime) {
  return Math.log1p(anime.popularity || 0);
}

function charPop(char) {
  return 0.7 * Math.log1p(char.favourites || 0) + 0.3 * Math.log1p(char.animePopularity || 0);
}

const THIS_YEAR = new Date().getFullYear();
function airRuns(a) {
  const to = a.status === 'RELEASING' ? THIS_YEAR : Math.max(a.startYear, a.endYear || a.startYear);
  // A short series spread over many years (a few OVAs, say) was not on air the whole time
  if (to - a.startYear > 2 && (a.episodes || 99) < 24) return [[a.startYear, a.startYear, a.format], [to, to, a.format]];
  return [[a.startYear, to, a.format]];
}

/**
 * AniList marks side-story OVAs and movies as "prequels", which made main series like Attack on Titan
 * count as sequels. Pick each franchise's real first TV series as its root instead.
 */
export function repairFranchises(entities) {
  const groups = new Map();
  for (const a of entities.anime) {
    const key = a.franchiseRootId || a.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a);
  }
  for (const group of groups.values()) {
    const tv = group.filter((a) => a.format === 'TV');
    const top = Math.max(...tv.map((a) => a.popularity || 0), 0);
    const main =
      tv
        .filter((a) => (a.popularity || 0) >= top * 0.2)
        .sort((a, b) => (a.seasonYear || 9999) - (b.seasonYear || 9999) || b.popularity - a.popularity)[0] ||
      group.find((a) => !a.isSequel) ||
      group.slice().sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0];
    for (const a of group) {
      a.franchiseRootId = main.id;
      a.isSequel = a !== main;
    }
    // Every stretch of years in which any season or movie of this series aired
    const runs = group.filter((a) => a.startYear && a.status !== 'NOT_YET_RELEASED' && a.format !== 'MUSIC').flatMap(airRuns);
    for (const a of group) a.aired = runs;
    // "Naruto Shippuden" is a fine way to say Naruto. Movies only lend their full titles.
    for (const a of group) {
      if (a === main || a.format === 'MUSIC' || a.status === 'NOT_YET_RELEASED') continue;
      const extra = [a.canonical, a.titleEnglish, a.titleRomaji].map(normalizeAlias).filter((t) => t.length > 3);
      main.seriesAliases = [...new Set([...(main.seriesAliases || []), ...extra])];
    }
  }
  // A nickname never takes the real title of a more popular, different series
  const titleOwner = new Map();
  for (const a of entities.anime) {
    for (const t of [a.canonical, a.titleEnglish, a.titleRomaji].map(normalizeAlias).filter(Boolean)) {
      if ((a.popularity || 0) > (titleOwner.get(t)?.popularity || 0)) titleOwner.set(t, a);
    }
  }
  for (const a of entities.anime) {
    a.aliases = (a.aliases || []).filter((t) => {
      const o = titleOwner.get(t);
      return !o || o.franchiseRootId === a.franchiseRootId || (o.popularity || 0) <= (a.popularity || 0) || normalizeAlias(a.canonical) === t;
    });
  }
  // Only names that no other series uses
  const owners = new Map();
  for (const a of entities.anime) for (const t of a.aliases || []) owners.set(t, (owners.get(t) || new Set()).add(a.franchiseRootId));
  for (const a of entities.anime) {
    if (!a.seriesAliases) continue;
    a.aliases = [...new Set([...(a.aliases || []), ...a.seriesAliases.filter((t) => !owners.has(t) || owners.get(t).size === 1)])];
  }
  return entities;
}

/** Spelling- and order-insensitive name key: "Satoru Gojou" and "Gojo Satoru" match. */
function looseName(name) {
  return normalizeAlias(name).replace(/ou/g, 'o').replace(/oo/g, 'o').replace(/uu/g, 'u').split(' ').sort().join(' ');
}

/**
 * Fallback popularity curve when a curated lore item has no AniList entity match.
 */
function fallbackPopFromRank(rank = 1, total = 20) {
  const r = Math.max(1, Number(rank) || 1);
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
      const loose = `~${looseName(k)}`;
      if (!charsByName.has(loose)) charsByName.set(loose, []);
      charsByName.get(loose).push(c);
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
    const candidates = [...new Set([...(idx.charsByName.get(norm) || []), ...(idx.charsByName.get(`~${looseName(raw)}`) || [])])];
    if (candidates.length === 0) continue;
    if (hintNorm) {
      const scoped = candidates.filter((c) =>
        normalizeAlias(c.primaryAnimeTitle || '').includes(hintNorm) || (c.aliases || []).includes(hintNorm)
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

function buildQuestionEntry(q, answers) {
  const out = {
    id: q.id,
    pack: q.pack,
    prompt: q.prompt,
    hint: q.hint,
    answers
  };
  if (q.topicGroup) out.topicGroup = q.topicGroup;
  if (q.entityType) out.entityType = q.entityType;
  return out;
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

  // 1. When entities are loaded, compile Dynamic Rules & Procedural Templates FIRST
  //    so dynamic rules always take precedence over any fallback curated IDs.
  if (entities) {
    for (const rule of dynamicRules) {
      if (seenIds.has(rule.id)) {
        warnings.push(`Skipping duplicate dynamic rule id: ${rule.id}`);
        continue;
      }
      // Trait questions start from the hand-checked list below, plus verified traits
      const isTrait = rule.topicGroup?.startsWith('trait:') && SEED_ANSWERS[rule.id];
      if (isTrait) continue;
      const raw = rule.query(entities, traits) || [];
      rule.entityType = raw[0]?.entityType;
      const answers = calibratePool(raw, rule.id, warnings, rule.entityType);

      if (answers.length < minDynamicAnswers) {
        const msg = `Dynamic rule "${rule.id}" produced only ${answers.length} answers (minimum ${minDynamicAnswers}).`;
        if (strict) {
          throw new Error(msg);
        }
        warnings.push(`⚠️ ${msg} Skipping from compiled output.`);
        continue;
      }

      seenIds.add(rule.id);
      compiled.push(buildQuestionEntry(rule, answers));
    }

    const procedural = generateProceduralQuestions(entities, traits, minProceduralAnswers);
    for (const p of procedural) {
      if (seenIds.has(p.id)) continue;
      const answers = calibratePool(p.candidates, p.id, warnings, p.candidates[0]?.entityType);
      if (answers.length < minProceduralAnswers) continue;
      seenIds.add(p.id);
      compiled.push(buildQuestionEntry({ ...p, entityType: p.candidates[0]?.entityType }, answers));
    }
  }

  // 2. Compile Curated Lore Questions (only for IDs not already emitted by dynamic rules)
  const seeded = entities
    ? dynamicRules
        .filter((r) => SEED_ANSWERS[r.id] && !seenIds.has(r.id))
        .map((r) => {
          const isAnime = /Name an anime|animated by|produced by/.test(r.prompt) && !/character/.test(r.prompt);
          return { ...r, entityType: isAnime ? 'anime' : 'character', answers: SEED_ANSWERS[r.id], seedRule: r };
        })
    : [];
  for (const q of [...seeded, ...curatedQuestions]) {
    if (seenIds.has(q.id)) {
      warnings.push(`Skipping curated question "${q.id}" because a dynamic rule already emitted it.`);
      continue;
    }

    // First pass: resolve any matching AniList entities to calibrate scale consistently
    const resolvedItems = q.answers.map((ans) => {
      const aliases = new Set(ans.aliases || []);
      let matchedPop = null;
      let entityId = null;
      const showHint = q.seedRule ? ans.canonical.match(/\(([^)]*)\)/)?.[1] : q.animeHint;

      if (idx && q.entityType === 'character') {
        const matched = findMatchingCharacter(ans, showHint, idx);
        if (matched) {
          entityId = matched.id;
          matchedPop = charPop(matched);
          for (const al of matched.aliases || []) aliases.add(al);
        }
      } else if (idx && q.entityType === 'anime') {
        const matched = findMatchingAnime(ans, idx);
        if (matched) {
          entityId = matched.id;
          matchedPop = animePop(matched);
          for (const al of matched.aliases || []) aliases.add(al);
        }
      }

      return { ans, aliases, matchedPop, entityId };
    });

    const matchedPops = resolvedItems
      .map((r) => r.matchedPop)
      .filter((v) => v !== null && Number.isFinite(v));

    let minMatchedPop = null;
    let maxMatchedPop = null;
    if (matchedPops.length > 0) {
      maxMatchedPop = Math.max(...matchedPops);
      minMatchedPop = Math.min(...matchedPops);
      if (maxMatchedPop - minMatchedPop < 1.5) {
        minMatchedPop = maxMatchedPop - 3.5;
      }
    }

    const totalAnswers = q.answers.length;
    const candidates = resolvedItems.map((item, idxItem) => {
      let pop;
      if (item.matchedPop !== null) {
        pop = item.matchedPop;
      } else if (matchedPops.length > 0) {
        // Interpolate unmatched entries onto the observed [minMatchedPop, maxMatchedPop] span
        const rank = Math.max(1, Number(item.ans.manualRank) || idxItem + 1);
        const t = totalAnswers > 1 ? Math.min(1, (rank - 1) / (totalAnswers - 1)) : 0.5;
        pop = maxMatchedPop - t * (maxMatchedPop - minMatchedPop);
      } else {
        pop = fallbackPopFromRank(item.ans.manualRank || idxItem + 1, totalAnswers);
      }

      return {
        canonical: item.ans.canonical,
        aliases: Array.from(item.aliases),
        pop,
        fixedDepth: item.ans.depth, // set by hand
        entityId: item.entityId
      };
    });

    if (q.seedRule) {
      // Add entries whose trait was actually verified (bios blanked so nothing is guessed from them)
      const noBios = { ...entities, characters: entities.characters.map((c) => ({ ...c, description: '' })) };
      const have = new Set(candidates.map((c) => c.entityId).filter(Boolean));
      const isNonHuman = q.id === 'char-non-human-mc';
      const verified = isNonHuman || !traits ? [] : q.seedRule.query(noBios, traits);
      for (const v of verified) if (!have.has(v.entityId)) candidates.push(v);
    }

    const answers = calibratePool(candidates, q.id, warnings, q.entityType);
    if (answers.length === 0) {
      throw new Error(`Curated question ${q.id} compiled to 0 answers`);
    }
    seenIds.add(q.id);
    compiled.push(buildQuestionEntry(q, answers));
  }

  // 3. Final Automated Validation
  for (const q of compiled) {
    if (!q.answers || q.answers.length === 0) {
      throw new Error(`Validation failed: ${q.id} has 0 answers.`);
    }
    let pctSum = 0;
    for (const a of q.answers) {
      if (!Number.isInteger(a.depth) || a.depth < 1 || a.depth > 1000) {
        throw new Error(`Validation failed: ${q.id} "${a.canonical}" has out-of-range depth ${a.depth}`);
      }
      if (!Number.isFinite(a.pct) || a.pct < 0 || a.pct > 100) {
        throw new Error(`Validation failed: ${q.id} "${a.canonical}" has invalid pct ${a.pct}`);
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
    "import { hydrateQuestions } from '../engine/hydrate.js';",
    "import { GENERATED, TABLE } from './generated.js';",
    '',
    '/**',
    ' * AUTO-GENERATED by scripts/compile-questions.mjs — DO NOT EDIT DIRECTLY.',
    ` * Compiled at: ${new Date().toISOString()}`,
    ` * Total prompts: ${questions.length}`,
    ' */',
    '',
    `export const PACKS = ${JSON.stringify(packs, null, 2)};`,
    '',
    `export const QUESTIONS = [\n${questions.map((q) => JSON.stringify(q)).join(',\n')},\n  ...hydrateQuestions(TABLE, GENERATED)\n];`,
    ''
  ].join('\n');
}

/** Only what the referee looks at, small enough to keep in Git and send to a host. */
export function slimEntities(entities) {
  return {
    anime: entities.anime.map((a) => ({
      id: a.id, canonical: a.canonical, titleRomaji: a.titleRomaji, aliases: a.aliases, seasonYear: a.seasonYear, format: a.format,
      episodes: a.episodes, studioNames: a.studioNames, genres: a.genres, source: a.source, popularity: a.popularity,
      aired: (a.aired || []).slice(0, 12).map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)),
      themes: (a.tags || []).filter((t) => t.rank >= 60).slice(0, 12).map((t) => t.name)
    })),
    characters: entities.characters.map((c) => ({
      id: c.id, name: c.name, alternatives: c.alternatives, aliases: c.aliases, primaryAnimeTitle: c.primaryAnimeTitle,
      gender: c.gender, favourites: c.favourites, animePopularity: c.animePopularity,
      description: String(c.description || '').replace(/\s+/g, ' ').slice(0, 260)
    }))
  };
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
    entities = repairFranchises(JSON.parse(fs.readFileSync(entitiesPath, 'utf8')));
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

  const { questions: generated, removed } = entities ? generateQuestions(entities, questions) : { questions: [], removed: {} };
  if (entities) {
    const levelOf = createLevels(entities);
    for (const q of questions) q.level = levelOf(q, q.answers.map((a) => a.entityId));
    for (const q of generated) q.level = levelOf(q, q.pool.map((e) => e.id));
    for (const q of [...questions, ...generated]) if (isVoice(q)) q.family = 'voice';
  }
  const { table, packed } = packQuestions(generated);
  for (const q of questions) markMix(q, q.answers);
  hydrateQuestions(table, packed).forEach((q, i) => markMix(packed[i], q.answers));
  const all = [...questions, ...packed];
  console.log(`🎲 In play: ${all.filter((q) => !q.benched).length} of ${all.length} questions, ${all.filter((q) => !q.benched && q.twist).length} of them twists`);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, formatQuestionsModule(PACKS, questions), 'utf8');
  const rows = (list) => list.map((x) => JSON.stringify(x)).join(',\n');
  fs.writeFileSync(
    path.join(path.dirname(outputPath), 'generated.js'),
    `// AUTO-GENERATED by scripts/compile-questions.mjs. Do not edit.\nexport const TABLE = [\n${rows(table)}\n];\n\nexport const GENERATED = [\n${rows(packed)}\n];\n`,
    'utf8'
  );
  if (entities) {
    const slim = zlib.gzipSync(JSON.stringify(slimEntities(entities)), { level: 9 });
    fs.writeFileSync(path.join(rootDir, 'server', 'anilist-facts.json.gz'), slim);
  }
  console.log(`✅ Generated ${generated.length} more questions (dropped: ${JSON.stringify(removed)})`);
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
