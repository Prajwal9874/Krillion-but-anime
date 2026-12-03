/**
 * Fills data/traits.json (hair colour, glasses, masks...) from the Kaggle "Anime Character Traits" CSV.
 * Strict on purpose: the name AND the show must both match, and unclear matches are skipped,
 * because a wrong match would give a character somebody else's hair.
 *
 * Usage: node scripts/import-kaggle.mjs   (expects kaggle/Anime_Triats.csv)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeAlias, stripParenthetical } from './lib/normalize.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const HAIR = {
  'White Hair': 'white', 'Green Hair': 'green', 'Pink Hair': 'pink', 'Blue Hair': 'blue',
  'Red Hair': 'red', 'Blonde Hair': 'blonde'
};
const VISUAL = { Glasses: 'glasses', Sunglasses: 'glasses', Masks: 'mask' }; // "Exotic Eyes" is left out: it includes ordinary characters with pretty eyes
const ARCHETYPE = { Cook: 'chef' };

/** Colours Kaggle gets wrong, checked by hand: "name|show" -> colour. */
const HAIR_FIXES = { 'L Lawliet|Death Note': 'black', 'Shalltear Bloodfallen|Overlord': 'white', 'Kallen Stadtfeld|Code Geass': 'red' };
const hairFix = (c) =>
  Object.entries(HAIR_FIXES).find(([k]) => {
    const [name, show] = k.split('|');
    return c.name === name && String(c.primaryAnimeTitle).startsWith(show);
  })?.[1];

/** Minimal CSV reader: quotes, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (src[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift() || [];
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

/** Reads a Python-style list: ['Death Note', "L's Successors"] */
export function parseList(text) {
  const out = [];
  const re = /'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"/g;
  for (let m; (m = re.exec(text || '')); ) out.push((m[1] ?? m[2]).replace(/\\(.)/g, '$1'));
  return out;
}

/** Order- and spelling-insensitive name: "Gojo Satoru" equals "Satoru Gojou". */
const nameKey = (n) =>
  normalizeAlias(stripParenthetical(n)).replace(/ou/g, 'o').replace(/oo/g, 'o').replace(/uu/g, 'u').split(' ').sort().join(' ');

export function matchTraits(entities, rows) {
  const root = new Map(entities.anime.map((a) => [a.id, a.franchiseRootId || a.id]));
  const titles = new Map();
  for (const a of entities.anime) {
    const set = titles.get(root.get(a.id)) || titles.set(root.get(a.id), new Set()).get(root.get(a.id));
    for (const t of [a.titleRomaji, a.titleEnglish, a.canonical, ...(a.aliases || [])]) {
      const n = normalizeAlias(t);
      if (n.length > 1) set.add(n);
    }
  }
  const byName = new Map();
  for (const row of rows) {
    const k = nameKey(row.Names);
    if (!k) continue;
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push({ row, shows: new Set([...parseList(row.Anime), ...parseList(row.Manga)].map(normalizeAlias)) });
  }

  const found = new Map();
  let unclear = 0;
  for (const c of entities.characters) {
    const mine = new Set();
    for (const id of c.animeIds) for (const t of titles.get(root.get(id)) || []) mine.add(t);
    const look = (names) => {
      const hits = new Map();
      for (const k of new Set(names.map(nameKey))) {
        for (const cand of byName.get(k) || []) {
          const shared = [...cand.shows].filter((x) => mine.has(x)).length;
          if (shared) hits.set(cand.row.Id, { row: cand.row, shared });
        }
      }
      return [...hits.values()].sort((x, y) => y.shared - x.shared);
    };
    // Other names are only trusted if they all point to one character (L also goes by a pop idol's name)
    let best = look([c.name]);
    if (!best.length) {
      best = look(c.alternatives || []);
      if (best.length > 1) { unclear += 1; continue; }
    }
    if (!best.length) continue;
    if (best[1] && best[1].shared === best[0].shared) { unclear += 1; continue; }
    found.set(c.id, best[0].row);
  }
  // One Kaggle row can't be two different characters
  const uses = new Map();
  for (const r of found.values()) uses.set(r.Id, (uses.get(r.Id) || 0) + 1);
  for (const [id, r] of found) if (uses.get(r.Id) > 1) { found.delete(id); unclear += 1; }
  return { found, unclear };
}

export function toTrait(character, row) {
  const tags = parseList(row.Tags);
  const pick = (map) => [...new Set(tags.map((t) => map[t]).filter(Boolean))];
  return {
    id: character.id,
    name: character.name,
    hairColor: hairFix(character) || (tags.includes('Bald') ? 'bald' : HAIR[row.Hair_Color] || null),
    visual: pick(VISUAL),
    archetype: pick(ARCHETYPE),
    confidence: 1,
    source: `kaggle-traits:${row.Id}`
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const entities = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'entities.json'), 'utf8'));
  const rows = parseCsv(fs.readFileSync(path.join(ROOT, 'kaggle', 'Anime_Triats.csv'), 'utf8'));
  const { found, unclear } = matchTraits(entities, rows);
  const characters = {};
  const counts = {};
  for (const c of entities.characters) {
    const row = found.get(c.id);
    if (!row) continue;
    const t = toTrait(c, row);
    if (!t.hairColor && !t.visual.length && !t.archetype.length) continue;
    characters[c.id] = t;
    for (const k of [t.hairColor, ...t.visual, ...t.archetype]) if (k) counts[k] = (counts[k] || 0) + 1;
  }
  fs.writeFileSync(
    path.join(ROOT, 'data', 'traits.json'),
    JSON.stringify({ updatedAt: new Date().toISOString(), characters }, null, 1)
  );
  console.log(`Matched ${found.size} of ${entities.characters.length} characters (${unclear} unclear, skipped).`);
  console.log('Usable traits:', counts);
}
