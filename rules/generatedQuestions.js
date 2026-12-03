/**
 * Builds questions automatically from AniList facts: themes, genres, years, studios, letters,
 * casts and voice actors, plus rule twists ("no Romance", "13 episodes or fewer", ...).
 * Output is compact: each question stores which entities answer it, not the answers themselves.
 */
import { normalizeAlias } from '../scripts/lib/normalize.mjs';
import { airedIn } from './dynamicQuestions.js';
import { funFactor } from '../public/js/engine/calibrate.js';

export const MIN_POOL = 15;
export const MAX_POOL = 350;
const MAX_AIRED_POOL = 700; // a series counts in every year it aired, so these lists are long
export const MAX_CAST_POOL = 900; // a huge cast is still a fair question
const TAG_RANK = 70; // how strongly AniList users agree the theme fits
const SAME_POOL = 0.8; // two questions sharing this much of their answers count as duplicates

// AniList theme -> [words after "anime", pack]. Themes that are vague, adult, or hard to guess are left out on purpose.
const THEMES = {
  School: ['set mainly at a school', 'slice'],
  Magic: ['about magic', 'scifi'],
  'Urban Fantasy': ['with supernatural things in the modern world', 'scifi'],
  'Coming of Age': ['about growing up', 'slice'],
  'Super Power': ['where characters have superpowers', 'shonen'],
  Isekai: ['where someone ends up in another world (isekai)', 'scifi'],
  'Female Harem': ['with a harem', 'slice'],
  Demons: ['with demons', 'shonen'],
  Swordplay: ['with lots of sword fighting', 'shonen'],
  'School Club': ['about a school club', 'slice'],
  Work: ['about people and their jobs', 'slice'],
  Parody: ['that makes fun of other shows (parody)', 'slice'],
  'Found Family': ['with a found family', 'slice'],
  Tsundere: ['with a tsundere', 'slice'],
  Kuudere: ['with a kuudere (cool, quiet type)', 'slice'],
  'Anti-Hero': ['with an anti-hero', 'shonen'],
  Crime: ['about crime', 'scifi'],
  Gore: ['known for being bloody', 'shonen'],
  'Family Life': ['about family life', 'slice'],
  War: ['about war', 'scifi'],
  Travel: ['about a journey', 'shonen'],
  'Love Triangle': ['with a love triangle', 'slice'],
  Politics: ['with lots of politics', 'scifi'],
  'Cute Girls Doing Cute Things': ['about cute girls doing cute things', 'slice'],
  Military: ['about the military', 'scifi'],
  Historical: ['set in the past', 'scifi'],
  Survival: ['about survival', 'scifi'],
  Henshin: ['where characters transform', 'shonen'],
  Rural: ['set in the countryside', 'slice'],
  Guns: ['with lots of guns', 'scifi'],
  Revenge: ['about revenge', 'shonen'],
  Iyashikei: ['that is calm and healing (iyashikei)', 'slice'],
  Medieval: ['in a medieval-style world', 'scifi'],
  Reincarnation: ['where someone is reborn', 'scifi'],
  Tragedy: ['that is a tragedy', 'scifi'],
  Dystopian: ['set in a dystopia', 'scifi'],
  Gods: ['with gods', 'scifi'],
  Mythology: ['that uses mythology', 'scifi'],
  Detective: ['with a detective', 'scifi'],
  Shounen: ['made for teen boys (shounen)', 'shonen'],
  Seinen: ['made for adult men (seinen)', 'scifi'],
  Shoujo: ['made for teen girls (shoujo)', 'slice'],
  Josei: ['made for adult women (josei)', 'slice'],
  'Post-Apocalyptic': ['set after the world falls apart', 'scifi'],
  Youkai: ['with youkai (Japanese spirits)', 'shonen'],
  Orphan: ['with an important orphan character', 'shonen'],
  'Otaku Culture': ['about otaku', 'slice'],
  Assassins: ['with assassins', 'shonen'],
  'Primarily Child Cast': ['where most main characters are kids', 'slice'],
  Animals: ['where animals are important', 'slice'],
  'Video Games': ['where video games are important', 'scifi'],
  Kemonomimi: ['with animal-eared characters', 'scifi'],
  'Martial Arts': ['about martial arts', 'shonen'],
  Aliens: ['with aliens', 'scifi'],
  'Body Horror': ['with body horror', 'scifi'],
  Witch: ['with witches', 'scifi'],
  'LGBTQ+ Themes': ['with LGBTQ+ themes', 'slice'],
  'Royal Affairs': ['about royalty', 'scifi'],
  Cohabitation: ['where characters end up living together', 'slice'],
  Vampire: ['with vampires', 'scifi'],
  Amnesia: ['with memory loss', 'scifi'],
  Fugitive: ['with someone on the run', 'scifi'],
  Robots: ['with robots', 'scifi'],
  Police: ['with police', 'scifi'],
  Conspiracy: ['with a conspiracy', 'scifi'],
  'Time Manipulation': ['with time travel or time powers', 'scifi'],
  'Battle Royale': ['with a battle royale', 'shonen'],
  Yuri: ["about girls' love (yuri)", 'slice'],
  'Virtual World': ['set in a virtual world', 'scifi'],
  Shapeshifting: ['with shapeshifters', 'scifi'],
  'Death Game': ['with a death game', 'scifi'],
  Bullying: ['about bullying', 'slice'],
  'Artificial Intelligence': ['with artificial intelligence', 'scifi'],
  'Time Skip': ['with a time skip', 'scifi'],
  Ghost: ['with ghosts', 'scifi'],
  Hikikomori: ['with a shut-in character (hikikomori)', 'slice'],
  Cyberpunk: ['that is cyberpunk', 'scifi'],
  Food: ['about food', 'slice'],
  Maids: ['with maids', 'slice'],
  Drawing: ['about drawing or art', 'slice'],
  Religion: ['where religion is important', 'scifi'],
  Dungeon: ['with dungeons', 'scifi'],
  Space: ['set in space', 'scifi'],
  Gangs: ['with gangs', 'shonen'],
  'Boarding School': ['set at a boarding school', 'slice'],
  Marriage: ['about marriage', 'slice'],
  Adoption: ['with an adopted character', 'slice'],
  Elf: ['with elves', 'scifi'],
  Delinquents: ['with delinquents', 'shonen'],
  Dragons: ['with dragons', 'scifi'],
  Samurai: ['with samurai', 'shonen'],
  Curses: ['with curses', 'shonen'],
  Parenthood: ['about being a parent', 'slice'],
  Writing: ['about writing', 'slice'],
  'Super Robot': ['with super robots', 'scifi'],
  Acting: ['about acting', 'slice'],
  Band: ['about a band', 'slice'],
  'Creature Taming': ['about taming creatures', 'scifi'],
  Steampunk: ['that is steampunk', 'scifi'],
  Medicine: ['about medicine', 'slice'],
  Idol: ['with idols', 'slice'],
  'Office Lady': ['with office workers', 'slice']
};

// AniList genre -> [label, pack]
const GENRES = {
  Action: ['Action', 'shonen'], Adventure: ['Adventure', 'shonen'], Comedy: ['Comedy', 'slice'], Drama: ['Drama', 'slice'],
  Fantasy: ['Fantasy', 'scifi'], Horror: ['Horror', 'scifi'], 'Mahou Shoujo': ['Magical Girl', 'slice'], Mecha: ['Mecha', 'scifi'],
  Music: ['Music', 'slice'], Mystery: ['Mystery', 'scifi'], Psychological: ['Psychological', 'scifi'], Romance: ['Romance', 'slice'],
  'Sci-Fi': ['Sci-Fi', 'scifi'], 'Slice of Life': ['Slice of Life', 'slice'], Sports: ['Sports', 'slice'],
  Supernatural: ['Supernatural', 'scifi'], Thriller: ['Thriller', 'scifi']
};

const ERAS = [
  ['pre2000', 'pre-2000', 0, 1999, 'before 2000'],
  ['2000s', '2000s', 2000, 2009, 'in 2000–2009'],
  ['early10s', 'early-2010s', 2010, 2014, 'in 2010–2014'],
  ['late10s', 'late-2010s', 2015, 2019, 'in 2015–2019'],
  ['2020s', '2020s', 2020, 2099, 'in 2020 or later']
];

const SOURCES = [
  ['manga', 'MANGA', 'based on a manga'],
  ['ln', 'LIGHT_NOVEL', 'based on a light novel'],
  ['original', 'ORIGINAL', "that isn't based on anything (anime original)"]
];

const SEQUELS = 'Sequels and later seasons count too.';
const slug = (t) => normalizeAlias(t).replace(/\s+/g, '-');
const an = (phrase) => `${/^[aeiou]/i.test(phrase) ? 'an' : 'a'} ${phrase}`;
const titles = (a) => [a.titleEnglish, a.titleRomaji].map((t) => (t || '').trim()).filter(Boolean);
const bareTitle = (t) => t.replace(/\([^)]*\)/g, '').trim();
export const isOneWord = (t) => /^[a-z0-9!?.';:]+$/i.test(bareTitle(t));
const animePop = (a) => Math.log1p(a.popularity || 0);
const charPop = (c) => 0.7 * Math.log1p(c.favourites || 0) + 0.3 * Math.log1p(c.animePopularity || 0);

/** Every possible question, best kinds first, before duplicates are removed. */
function listQuestions(entities) {
  const out = [];
  const roots = entities.anime.filter((a) => !a.isSequel && a.seasonYear && ['TV', 'MOVIE', 'ONA', 'OVA'].includes(a.format));
  const tagsOf = new Map(roots.map((a) => [a.id, new Set(a.tags.filter((t) => t.rank >= TAG_RANK).map((t) => t.name))]));
  const hasGenre = (g) => (a) => a.genres.includes(g);
  const hasTag = (t) => (a) => tagsOf.get(a.id).has(t);
  const inEra = ([, , lo, hi]) => (a) => airedIn(a, lo, hi);
  const movies = entities.anime.filter((a) => a.format === 'MOVIE' && a.startYear !== null && a.status !== 'NOT_YET_RELEASED');
  for (const m of movies) if (!tagsOf.has(m.id)) tagsOf.set(m.id, new Set(m.tags.filter((t) => t.rank >= TAG_RANK).map((t) => t.name)));
  const family = new Map();
  for (const a of entities.anime) {
    if (!family.has(a.franchiseRootId)) family.set(a.franchiseRootId, []);
    family.get(a.franchiseRootId).push(a);
  }
  const hasSeason = (test) => (a) => (family.get(a.franchiseRootId) || [a]).some((x) => x.format === 'TV' && x.episodes && x.status !== 'RELEASING' && test(x.episodes));
  const add = (q) => out.push({ entityType: 'anime', ...q });

  // Subjects that eras and twists attach to. `noun` takes an optional word in front: "an early-2010s anime with ghosts".
  const subjects = [
    ...Object.entries(THEMES).map(([tag, [phrase, pack]]) => ({
      key: `theme-${slug(tag)}`, topic: `tag:${slug(tag)}`, pack, test: hasTag(tag), kind: 'theme',
      noun: (front = '', what = 'anime') => `${an(`${front}${what}`)} ${phrase}`
    })),
    ...Object.entries(GENRES).map(([genre, [label, pack]]) => ({
      key: `genre-${slug(genre)}`, topic: `genre:${slug(genre)}`, pack, test: hasGenre(genre), kind: 'genre', genre,
      noun: (front = '', what = 'anime') => an(`${front}${label} ${what}`)
    }))
  ];
  for (const s of subjects) s.pool = roots.filter(s.test);

  // 1. Themes on their own
  for (const s of subjects.filter((x) => x.kind === 'theme')) {
    add({ id: `g-${s.key}`, family: 'theme', pack: s.pack, topicGroup: s.topic, prompt: `Name ${s.noun()}`, hint: `From AniList's theme tags. ${SEQUELS}`, pool: s.pool });
  }

  // 2. Casts of well-known shows
  const byId = new Map(entities.anime.map((a) => [a.id, a]));
  const casts = new Map();
  for (const c of entities.characters) {
    if (/narrat/i.test(c.name)) continue;
    for (const root of new Set((c.animeIds || []).map((id) => byId.get(id)?.franchiseRootId).filter(Boolean))) {
      if (!casts.has(root)) casts.set(root, []);
      casts.get(root).push(c);
    }
  }
  const popularCasts = [...casts].filter(([id]) => byId.get(id).popularity >= 200000).sort((a, b) => byId.get(b[0]).popularity - byId.get(a[0]).popularity);
  const castPack = (a) => (a.tags.some((t) => t.name === 'Shounen' && t.rank >= 60) ? 'shonen' : a.genres.includes('Sci-Fi') || a.genres.includes('Fantasy') ? 'scifi' : a.genres.includes('Romance') || a.genres.includes('Slice of Life') ? 'slice' : 'characters');
  for (const [id, cast] of popularCasts) {
    const show = byId.get(id);
    const name = bareTitle(show.canonical);
    const base = { entityType: 'character', pack: castPack(show), topicGroup: `franchise:${id}`, shortNames: true };
    add({ ...base, id: `g-cast-${id}`, family: 'cast', prompt: `Name a character from ${name}`, hint: 'Any named character from any season.', pool: cast });
    add({ ...base, id: `g-cast-${id}-women`, family: 'twist', prompt: `Name a female character from ${name}`, hint: 'Any season counts.', pool: cast.filter((c) => c.gender === 'Female') });
    add({ ...base, id: `g-cast-${id}-men`, family: 'twist', prompt: `Name a male character from ${name}`, hint: 'Any season counts.', pool: cast.filter((c) => c.gender === 'Male') });
    add({
      ...base, id: `g-cast-${id}-side`, family: 'twist', prompt: `Name a character from ${name} who is NOT a main character`, hint: 'Side characters only, going by AniList.',
      pool: cast.filter((c) => !(c.animeIds || []).some((aid) => byId.get(aid)?.franchiseRootId === id && c.rolesByAnime?.[aid] === 'MAIN'))
    });
  }

  // 3. Voice actors
  const charById = new Map(entities.characters.map((c) => [c.id, c]));
  for (const v of entities.staff.filter((x) => (x.favourites || 0) >= 2000).sort((a, b) => b.favourites - a.favourites)) {
    const roles = (v.characterIds || []).map((id) => charById.get(id)).filter((c) => c && !/narrat/i.test(c.name));
    const base = { entityType: 'character', pack: 'creators', topicGroup: 'seiyuu', withShow: true };
    add({ ...base, id: `g-voice-${v.id}`, family: 'voice', prompt: `Name a character voiced by ${v.name}`, hint: 'Japanese voice roles.', pool: roles });
    add({ ...base, id: `g-voice-${v.id}-main`, family: 'twist', prompt: `Name a MAIN character voiced by ${v.name}`, hint: 'Japanese voice roles. Main characters only, going by AniList.', pool: roles.filter((c) => Object.values(c.rolesByAnime || {}).includes('MAIN')) });
  }

  // 4. Theme or genre + time period
  for (const s of subjects) {
    for (const era of ERAS) {
      add({ id: `g-${s.key}-${era[0]}`, family: s.kind === 'theme' ? 'themeEra' : 'genreEra', pack: s.pack, topicGroup: s.topic, maxPool: MAX_AIRED_POOL, prompt: s.kind === 'theme' ? `Name ${s.noun()}, aired ${era[4]}` : `Name ${s.noun()} that aired ${era[4]}`, hint: 'Any season or movie from then counts.', pool: s.pool.filter(inEra(era)) });
    }
  }

  // 5. Two genres
  const genres = subjects.filter((s) => s.kind === 'genre');
  genres.forEach((a, i) =>
    genres.slice(i + 1).forEach((b) => {
      add({ id: `g-${a.key}-${b.key}`, family: 'genrePair', pack: a.pack, topicGroup: a.topic, prompt: `Name an anime that is both ${GENRES[a.genre][0]} and ${GENRES[b.genre][0]}`, hint: `Going by AniList's genres. ${SEQUELS}`, pool: a.pool.filter(b.test) });
    })
  );

  // 6. Studios (any season by that studio counts as the series)
  const rootIds = new Map(roots.map((a) => [a.id, a]));
  for (const st of entities.studios) {
    const pool = [...new Set(entities.anime.filter((a) => a.studioIds.includes(st.id)).map((a) => rootIds.get(a.franchiseRootId)).filter(Boolean))];
    const base = { pack: 'creators', topicGroup: `studio:${slug(st.name)}` };
    add({ ...base, id: `g-studio-${st.id}`, family: 'studio', prompt: `Name an anime made by ${st.name}`, hint: 'Any season made by this studio counts.', pool });
    for (const g of genres) add({ ...base, id: `g-studio-${st.id}-${g.key}`, family: 'twist', prompt: `Name ${g.noun()} made by ${st.name}`, hint: 'Any season made by this studio counts.', pool: pool.filter(g.test) });
  }

  // 7. Years and letters
  for (const year of [...new Set(roots.flatMap((a) => a.aired?.length ? a.aired.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => from + i)) : [a.seasonYear]))].sort()) {
    add({ id: `g-year-${year}`, family: 'year', pack: 'creators', topicGroup: 'year', prompt: `Name an anime that aired in ${year}`, hint: 'Any season or movie from that year counts.', maxPool: MAX_AIRED_POOL, pool: roots.filter((a) => airedIn(a, year, year)) });
  }
  for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
    const starts = (a) => titles(a).some((t) => t.toLowerCase().startsWith(letter));
    const L = letter.toUpperCase();
    const base = { pack: 'creators', topicGroup: 'letter', titleRule: `starts:${letter}`, hint: `English or Japanese title starting with ${L}.` };
    add({ ...base, id: `g-letter-${letter}`, family: 'letter', prompt: `Name an anime starting with the letter ${L}`, pool: roots.filter(starts) });
    for (const s of subjects) {
      add({ ...base, pack: s.pack, id: `g-letter-${letter}-${s.key}`, family: s.kind === 'genre' ? 'letter' : 'twist', prompt: `Name ${s.noun()} starting with the letter ${L}`.replace(/^(Name an? anime) (.+) starting with the letter (.)$/, '$1 $2, with a title starting with $3'), pool: s.pool.filter(starts) });
    }
  }

  // 8. Rule twists on every theme and genre
  for (const s of subjects) {
    const twist = (id, prompt, hint, test, more = {}) =>
      add({ id: `g-${s.key}-${id}`, family: 'twist', pack: s.pack, topicGroup: s.topic, prompt, hint, pool: s.pool.filter(test), ...more });
    const named = (rest) => `Name ${s.noun()}${rest}`;
    const comma = s.kind === 'theme' ? ', ' : ' ';
    twist('short', named(`${comma}with a season of 13 episodes or fewer`), 'Any TV season counts.', hasSeason((n) => n <= 13));
    twist('long', named(`${comma}with a season of 24 episodes or more`), 'Any TV season counts.', hasSeason((n) => n >= 24));
    twist('movie', `Name ${s.noun('', 'anime movie')}`, 'Any movie counts, including ones from a TV series.', () => true, { pool: movies.filter(s.test) });
    twist('oneword', named(`${comma}with a one-word title`), 'English or Japanese title that is a single word.', (a) => titles(a).some(isOneWord), { titleRule: 'oneword' });
    twist('girl-lead', named(`${comma}with a female lead`), `Going by AniList. ${SEQUELS}`, hasTag('Female Protagonist'));
    twist('boy-lead', named(`${comma}with a male lead`), `Going by AniList. ${SEQUELS}`, hasTag('Male Protagonist'));
    for (const [id, source, phrase] of SOURCES) twist(id, named(`${comma}${phrase}`), SEQUELS, (a) => a.source === source);
    for (const g of genres) {
      if (g.genre === s.genre) continue;
      twist(`no-${slug(g.genre)}`, named(` (but NOT ${GENRES[g.genre][0]})`), `It must not have the ${GENRES[g.genre][0]} genre on AniList. ${SEQUELS}`, (a) => !g.test(a));
      if (s.kind === 'theme') twist(`and-${slug(g.genre)}`, `Name ${an(`${GENRES[g.genre][0]} ${s.noun().replace(/^an? /, '')}`)}`, `Going by AniList. ${SEQUELS}`, g.test);
    }
  }
  return out;
}

/** Drops questions that are too small, too broad, or nearly the same as a better one. */
export function generateQuestions(entities, existing = []) {
  const kept = [];
  const index = new Map(); // entity -> kept pools that contain it
  const prompts = new Set(existing.map((q) => normalizeAlias(q.prompt)));
  const remember = (keys) => {
    const set = new Set(keys);
    const n = kept.length;
    kept.push(set);
    for (const k of set) {
      if (!index.has(k)) index.set(k, []);
      index.get(k).push(n);
    }
  };
  for (const q of existing) remember(q.answers.filter((a) => a.entityId).map((a) => `${q.entityType}:${a.entityId}`));

  const removed = { small: 0, broad: 0, duplicate: 0 };
  const questions = [];
  for (const q of listQuestions(entities)) {
    const pool = [...new Map(q.pool.map((e) => [e.id, e])).values()];
    if (pool.length < MIN_POOL) { removed.small += 1; continue; }
    if (pool.length > (q.maxPool || (q.entityType === 'character' ? MAX_CAST_POOL : MAX_POOL))) { removed.broad += 1; continue; }
    const keys = pool.map((e) => `${q.entityType}:${e.id}`);
    const shared = new Map();
    for (const k of keys) for (const n of index.get(k) || []) shared.set(n, (shared.get(n) || 0) + 1);
    const prompt = normalizeAlias(q.prompt);
    let duplicate = prompts.has(prompt);
    for (const [n, both] of shared) {
      if (both / (keys.length + kept[n].size - both) >= SAME_POOL) { duplicate = true; break; }
    }
    if (duplicate) { removed.duplicate += 1; continue; }
    prompts.add(prompt);
    remember(keys);
    questions.push({ ...q, pool });
  }
  return { questions, removed };
}

/** Packs questions so the browser gets each title and character only once. */
export function packQuestions(questions) {
  const table = [];
  const at = new Map();
  const indexOf = (type, e) => {
    const key = `${type}:${e.id}`;
    if (!at.has(key)) {
      const round = (n) => Math.round(n * 100) / 100;
      const name = type === 'anime' ? e.canonical : e.name;
      const aliases = (e.aliases || []).filter((al) => al !== normalizeAlias(name));
      at.set(key, table.length);
      table.push(
        type === 'anime'
          ? [e.id, name, titles(e).find((t) => t !== name) || 0, aliases, round(animePop(e)), funFactor(e.favourites, e.popularity)]
          : [e.id, name, bareTitle(e.primaryAnimeTitle || '') || 0, aliases, round(charPop(e)), funFactor(e.favourites, e.animePopularity)]
      );
    }
    return at.get(key);
  };
  const packed = questions.map(({ pool, maxPool, ...q }) => {
    const ids = pool.map((e) => indexOf(q.entityType, e)).sort((a, b) => a - b);
    return { ...q, pool: ids.map((n, i) => (n - (i ? ids[i - 1] : 0)).toString(36)).join('.') };
  });
  return { table, packed };
}
