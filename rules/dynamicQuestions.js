import { normalizeAlias, stripParenthetical } from '../scripts/lib/normalize.mjs';
import { funFactor } from '../public/js/engine/calibrate.js';

/**
 * Layer 3B: Declarative Dynamic Rules & Procedural Compound Templates
 *
 * Queries normalized data/entities.json and data/traits.json to generate
 * broad, studio, genre, era, character-trait, and compound prompts.
 */

function hasGenre(anime, genre) {
  return (anime.genres || []).some((g) => g.toLowerCase() === genre.toLowerCase());
}

function hasTag(anime, tagName, minRank = 35) {
  return (anime.tags || []).some(
    (t) => t.name.toLowerCase() === tagName.toLowerCase() && (t.rank || 0) >= minRank
  );
}

function hasStudio(anime, pattern) {
  const p = pattern.toLowerCase();
  return (anime.studioNames || []).some((s) => s.toLowerCase().includes(p));
}

/** Did any season or movie of this series air in these years? Pass `format` to count only that kind. */
export function airedIn(a, lo, hi, format = null) {
  if (a.aired?.length) return a.aired.some(([from, to, f]) => from <= hi && to >= lo && (!format || f === format));
  return Boolean(a.seasonYear) && a.seasonYear >= lo && a.seasonYear <= hi && (!format || a.format === format);
}

function animePop(anime) {
  return Math.log1p(anime.popularity || 0);
}

function charPop(char) {
  return 0.7 * Math.log1p(char.favourites || 0) + 0.3 * Math.log1p(char.animePopularity || 0);
}

function toAnimeCandidate(anime, extraAliases = []) {
  const aliases = new Set(anime.aliases || [normalizeAlias(anime.canonical)]);
  for (const al of extraAliases) {
    if (al) aliases.add(al);
  }
  return {
    canonical: anime.canonical,
    aliases: Array.from(aliases),
    pop: animePop(anime),
    fun: funFactor(anime.favourites, anime.popularity),
    entityId: anime.id,
    entityType: 'anime'
  };
}

/**
 * Deduplicate matched anime by franchiseRootId so studio-switches on sequels
 * (e.g. AoT Final Season -> MAPPA, Vinland Saga S2 -> MAPPA) are NOT dropped.
 * Keeps the highest-popularity matched entry per franchise and includes root aliases.
 */
export function dedupeByFranchise(matchedAnime, allAnime = []) {
  const byId = new Map(allAnime.map((a) => [a.id, a]));
  const groups = new Map();

  for (const a of matchedAnime) {
    const rootId = a.franchiseRootId || a.id;
    const existing = groups.get(rootId);
    if (!existing || (a.popularity || 0) > (existing.popularity || 0)) {
      groups.set(rootId, a);
    }
  }

  return Array.from(groups.values()).map((best) => {
    const root = byId.get(best.franchiseRootId);
    if (best.isSequel && root) {
      return {
        canonical: `${root.canonical} (${stripParenthetical(best.canonical)})`,
        aliases: Array.from(new Set([...(best.aliases || []), ...(root.aliases || [])])),
        pop: animePop(best),
        fun: funFactor(best.favourites, best.popularity),
        entityId: best.id,
        entityType: 'anime'
      };
    }
    return toAnimeCandidate(best);
  });
}

function toCharacterCandidate(char, includeShowSuffix = true, showScopedShortAlias = false) {
  const canonical =
    includeShowSuffix && char.primaryAnimeTitle
      ? `${char.name} (${stripParenthetical(char.primaryAnimeTitle)})`
      : char.name;
  const aliases = new Set(char.aliases || [normalizeAlias(char.name)]);
  if (showScopedShortAlias) {
    for (const part of normalizeAlias(char.name).split(' ')) {
      if (part.length >= 3) aliases.add(part);
    }
  }
  return {
    canonical,
    aliases: Array.from(aliases),
    pop: charPop(char),
    fun: funFactor(char.favourites, char.animePopularity),
    entityId: char.id,
    entityType: 'character'
  };
}

function buildFranchiseEpisodeTotals(animeList) {
  const totals = new Map();
  for (const a of animeList) {
    const root = a.franchiseRootId || a.id;
    if (a.format === 'TV') totals.set(root, (totals.get(root) || 0) + (a.episodes || 0));
  }
  return totals;
}

function getValidTrait(traits, charId, category = null) {
  const t = traits?.characters?.[String(charId)];
  if (!t || t.error || t.filteredLowConfidence) return null;
  if (category && t.confidence && typeof t.confidence === 'object') {
    const score = Number(t.confidence[category] ?? 0);
    if (score < 0.75) return null;
  }
  return t;
}

// Bios mention other characters ("Shanks' red hair" is in Usopp's), so the compiler turns this off
// for real builds and starts from the hand-checked list in seedAnswers.js instead.
/** All seasons and movies of the shows picked by `test`. */
function franchiseIds(entities, test) {
  const roots = new Set(entities.anime.filter(test).map((a) => a.franchiseRootId ?? a.id));
  return new Set(entities.anime.filter((a) => test(a) || roots.has(a.franchiseRootId ?? a.id)).map((a) => a.id));
}

function descriptionIncludes(char, regex) {
  return regex.test(char.description || '');
}

const NON_HUMAN_ANIME_TAGS = [
  'Anthropomorphism', 'Demons', 'Vampire', 'Aliens',
  'Artificial Intelligence', 'Elves', 'Dragons', 'Gods', 'Robots'
];

/**
 * Core declarative dynamic rules (migrated from hardcoded questions.js).
 */
export const DYNAMIC_RULES = [
  // ================= STUDIOS & CREATORS =================
  {
    id: 'creators-studios',
    pack: 'creators',
    topicGroup: 'studio:list',
    prompt: 'Name a major Japanese anime animation studio',
    hint: 'Studios that animate TV series or theatrical films.',
    query: (entities) =>
      (entities.studios || [])
        .filter((s) => (s.animeIds || []).length >= 3)
        .map((s) => ({
          canonical: s.name,
          aliases: s.aliases || [normalizeAlias(s.name)],
          pop: Math.log1p(s.topPopularity || 0) + 0.25 * Math.log1p(s.animeIds.length),
          entityId: s.id,
          entityType: 'studio'
        }))
  },
  {
    id: 'creators-ghibli',
    pack: 'creators',
    topicGroup: 'studio:ghibli',
    prompt: 'Name a Studio Ghibli animated film',
    hint: 'Feature films produced by Studio Ghibli.',
    query: (entities) =>
      dedupeByFranchise(
        entities.anime.filter((a) => hasStudio(a, 'ghibli') && a.format === 'MOVIE'),
        entities.anime
      )
  },
  {
    id: 'creators-mappa-anime',
    pack: 'creators',
    topicGroup: 'studio:mappa',
    prompt: 'Name an anime produced/animated by studio MAPPA',
    hint: 'TV anime or anime films animated by MAPPA (including later seasons).',
    query: (entities) =>
      dedupeByFranchise(
        entities.anime.filter((a) => hasStudio(a, 'mappa')),
        entities.anime
      )
  },
  {
    id: 'creators-kyoani',
    pack: 'creators',
    topicGroup: 'studio:kyoani',
    prompt: 'Name an anime produced by Kyoto Animation (KyoAni)',
    hint: 'TV series or films animated by Kyoto Animation.',
    query: (entities) =>
      dedupeByFranchise(
        entities.anime.filter((a) => hasStudio(a, 'kyoto animation')),
        entities.anime
      )
  },
  {
    id: 'creators-ufotable',
    pack: 'creators',
    topicGroup: 'studio:ufotable',
    prompt: 'Name an anime animated by studio Ufotable',
    hint: 'TV series, OVAs, or films animated by Ufotable.',
    query: (entities) =>
      dedupeByFranchise(
        entities.anime.filter((a) => hasStudio(a, 'ufotable')),
        entities.anime
      )
  },
  {
    id: 'creators-madhouse',
    pack: 'creators',
    topicGroup: 'studio:madhouse',
    prompt: 'Name an anime produced by studio Madhouse',
    hint: 'TV anime or films animated by Madhouse.',
    query: (entities) =>
      dedupeByFranchise(
        entities.anime.filter((a) => hasStudio(a, 'madhouse')),
        entities.anime
      )
  },
  {
    id: 'creators-bones',
    pack: 'creators',
    topicGroup: 'studio:bones',
    prompt: 'Name an anime produced by Studio Bones',
    hint: 'Series or films animated by Studio Bones.',
    query: (entities) =>
      dedupeByFranchise(
        entities.anime.filter((a) => (a.studioNames || []).some((s) => s.toLowerCase() === 'bones')),
        entities.anime
      )
  },
  {
    id: 'creators-kyoto-or-wit',
    pack: 'creators',
    topicGroup: 'studio:wit',
    prompt: 'Name an anime animated by Wit Studio',
    hint: 'TV anime or films produced by Wit Studio.',
    query: (entities) =>
      dedupeByFranchise(
        entities.anime.filter((a) => hasStudio(a, 'wit studio')),
        entities.anime
      )
  },
  {
    id: 'creators-trigger',
    pack: 'creators',
    topicGroup: 'studio:trigger',
    prompt: 'Name an anime produced by Studio Trigger',
    hint: 'TV anime, ONA, or films animated by Trigger.',
    query: (entities) =>
      dedupeByFranchise(
        entities.anime.filter((a) => (a.studioNames || []).some((s) => s.toLowerCase() === 'trigger')),
        entities.anime
      )
  },
  {
    id: 'creators-non-ghibli-movies',
    pack: 'creators',
    topicGroup: 'format:movie',
    prompt: 'Name a standalone anime movie (NOT Studio Ghibli)',
    hint: 'Theatrical anime films not animated by Studio Ghibli and not sequels.',
    query: (entities) =>
      entities.anime
        .filter((a) => a.format === 'MOVIE' && !a.isSequel && !hasStudio(a, 'ghibli'))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'creators-light-novels',
    pack: 'scifi',
    topicGroup: 'source:light-novel',
    prompt: 'Name an anime adapted from a Light Novel',
    hint: 'Series whose original source material is a Japanese light novel.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && a.source === 'LIGHT_NOVEL')
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'creators-video-game-adaptations',
    pack: 'creators',
    topicGroup: 'source:video-game',
    prompt: 'Name an anime adapted from a video game',
    hint: 'Based on an RPG, action game, gacha, or arcade game.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && a.source === 'VIDEO_GAME')
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'creators-chinese-donghua-or-korean-manhwa',
    pack: 'creators',
    topicGroup: 'origin:kr-cn',
    prompt: 'Name an anime adapted from a Korean webtoon/manhwa or Chinese story',
    hint: 'Animated adaptations originating from Korea or China.',
    query: (entities) =>
      entities.anime
        .filter(
          (a) =>
            !a.isSequel &&
            (a.countryOfOrigin === 'CN' ||
              a.countryOfOrigin === 'KR' ||
              (['WEB_NOVEL', 'COMIC'].includes(a.source) && a.countryOfOrigin !== 'JP'))
        )
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'creators-short-titles',
    pack: 'creators',
    topicGroup: 'meta:title-length',
    prompt: 'Name an anime whose title is a single word',
    hint: 'Official English or Romaji single-word title (e.g. Naruto, Bleach, Monster, Gintama).',
    query: (entities) =>
      entities.anime
        .filter((a) => {
          if (a.isSequel) return false;
          const eng = stripParenthetical(a.titleEnglish || '');
          const rom = stripParenthetical(a.titleRomaji || '');
          const singleEng = eng && !/\s/.test(eng) && /^[a-zA-Z0-9!?.';:-]+$/.test(eng);
          const singleRom = rom && !/\s/.test(rom) && /^[a-zA-Z0-9!?.';:-]+$/.test(rom);
          return singleEng || singleRom;
        })
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'creators-100-plus-episodes',
    pack: 'shonen',
    topicGroup: 'format:long-running',
    prompt: 'Name an anime series with MORE than 100 episodes',
    hint: 'Long-running series (single run or combined franchise > 100 episodes).',
    query: (entities) => {
      const totals = buildFranchiseEpisodeTotals(entities.anime);
      return entities.anime
        .filter((a) => !a.isSequel && ((a.episodes || 0) > 100 || (totals.get(a.id) || 0) > 100))
        .map((a) => toAnimeCandidate(a));
    }
  },
  {
    id: 'creators-2024-2025-hits',
    pack: 'creators',
    topicGroup: 'era:modern-2024',
    prompt: 'Name an anime that aired in 2024 or newer',
    hint: 'Any season or movie from 2024 on counts.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && airedIn(a, 2024, 2099))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'scifi-anime-on-netflix-originals',
    pack: 'creators',
    topicGroup: 'era:2020s',
    prompt: 'Name a popular anime that aired in the 2020s',
    hint: 'Any season or movie from 2020 on counts.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && airedIn(a, 2020, 2099) && a.popularity >= 50000)
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'creators-japanese-seiyuu',
    pack: 'creators',
    topicGroup: 'seiyuu',
    prompt: 'Name a legendary Japanese anime voice actor (Seiyuu)',
    hint: 'Well-known Japanese voice actors (e.g. Kenjiro Tsuda, Hiroshi Kamiya, Kana Hanazawa).',
    query: (entities) =>
      (entities.staff || [])
        .filter((s) => (s.characterIds || []).length >= 4 && (s.favourites || 0) >= 400)
        .map((s) => ({
          canonical: s.name,
          aliases: s.aliases || [normalizeAlias(s.name)],
          pop: Math.log1p(s.favourites || 0) + 0.15 * Math.log1p(s.characterIds.length),
          entityId: s.id,
          entityType: 'staff'
        }))
  },

  // ================= GENRES, ERAS & FORMATS =================
  {
    id: 'scifi-isekai',
    pack: 'scifi',
    topicGroup: 'genre:isekai',
    prompt: 'Name an isekai anime (reincarnated or transported to another world)',
    hint: 'Protagonist is summoned, reincarnated, or trapped in another world.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasTag(a, 'Isekai', 60))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'scifi-mecha',
    pack: 'scifi',
    topicGroup: 'genre:mecha',
    prompt: 'Name a mecha anime featuring giant piloted robots',
    hint: 'Series centered around piloted giant robots or mechs.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasGenre(a, 'Mecha'))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'scifi-time-travel',
    pack: 'scifi',
    topicGroup: 'tag:time-travel',
    prompt: 'Name an anime involving time travel or time loops',
    hint: 'Characters jumping back/forward in time or reliving loops.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Time Manipulation', 65) || hasTag(a, 'Time Loop', 60)))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'scifi-seinen',
    pack: 'scifi',
    topicGroup: 'demo:seinen',
    prompt: 'Name a seinen anime (targeted at adult audiences)',
    hint: 'Adapted from seinen manga or tagged Seinen.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasTag(a, 'Seinen', 60))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'scifi-cyberpunk',
    pack: 'scifi',
    topicGroup: 'tag:cyberpunk',
    prompt: 'Name a cyberpunk or dystopian sci-fi anime',
    hint: 'Futuristic tech, neon megacities, surveillance states, or cybernetics.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Cyberpunk', 60) || hasTag(a, 'Dystopian', 78)))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'scifi-90s-classics',
    pack: 'scifi',
    topicGroup: 'era:90s',
    prompt: 'Name an anime TV series that aired in the 1990s',
    hint: 'Any season that aired between 1990 and 1999 counts.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && airedIn(a, 1990, 1999, 'TV'))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'scifi-anime-on-netflix-movies-or-ova',
    pack: 'scifi',
    topicGroup: 'era:pre90s',
    prompt: 'Name an anime that aired before 1990',
    hint: 'TV series or films released in 1989 or earlier.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && airedIn(a, 0, 1989))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'scifi-dark-fantasy',
    pack: 'scifi',
    topicGroup: 'genre:dark-fantasy',
    prompt: 'Name a dark fantasy anime',
    hint: 'Grim, bloody, or bleak fantasy worlds with monsters, curses, or tragedy.',
    query: (entities) =>
      entities.anime
        .filter(
          (a) =>
            !a.isSequel &&
            hasGenre(a, 'Fantasy') &&
            (hasTag(a, 'Gore', 60) || hasTag(a, 'Tragedy', 65) || hasGenre(a, 'Horror'))
        )
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'scifi-space-anime',
    pack: 'scifi',
    topicGroup: 'tag:space',
    prompt: 'Name an anime set primarily in outer space or across planets',
    hint: 'Space operas, bounty hunters, astronauts, or interplanetary crews.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Space', 70) || hasTag(a, 'Space Opera', 60)))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'scifi-death-games',
    pack: 'scifi',
    topicGroup: 'tag:death-game',
    prompt: 'Name an anime featuring a survival or death game',
    hint: 'Characters forced to compete in lethal games or traps to survive.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasTag(a, 'Death Game', 50))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'scifi-psychological',
    pack: 'scifi',
    topicGroup: 'genre:psychological',
    prompt: 'Name a psychological thriller or mystery anime',
    hint: 'Mind games, detective mysteries, or psychological tension.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasGenre(a, 'Psychological') || hasGenre(a, 'Mystery')) && !hasGenre(a, 'Comedy'))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'scifi-anime-on-earth-postapoc',
    pack: 'scifi',
    topicGroup: 'tag:post-apoc',
    prompt: 'Name a post-apocalyptic anime',
    hint: 'Set after civilization collapsed (petrification, war, monsters, ecological ruin).',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasTag(a, 'Post-Apocalyptic', 75))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'scifi-isekai-video-game',
    pack: 'scifi',
    topicGroup: 'tag:virtual-world',
    prompt: 'Name an anime set inside a video game or virtual world',
    hint: 'Players trapped in, logging into, or reincarnated inside a game system.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasTag(a, 'Virtual World', 60))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'slice-sports',
    pack: 'slice',
    topicGroup: 'genre:sports',
    prompt: 'Name a sports anime',
    hint: 'Series centered on competitive athletics or sports teams.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasGenre(a, 'Sports'))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'slice-romcom',
    pack: 'slice',
    topicGroup: 'genre:romance',
    prompt: 'Name a romance or romantic-comedy anime',
    hint: 'Series where romance or relationship comedy is a core focus.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasGenre(a, 'Romance'))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'slice-music-band',
    pack: 'slice',
    topicGroup: 'genre:music',
    prompt: 'Name an anime primarily about music, bands, or idols',
    hint: 'Playing instruments, forming bands, orchestras, or idol groups.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasGenre(a, 'Music') || hasTag(a, 'Band', 70) || hasTag(a, 'Idol', 70)))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'slice-cozy-iyashikei',
    pack: 'slice',
    topicGroup: 'tag:iyashikei',
    prompt: 'Name a cozy slice-of-life / "iyashikei" (healing) anime',
    hint: 'Relaxing, heartwarming shows like camping, rural life, or daily hangs.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Iyashikei', 50) || (hasGenre(a, 'Slice of Life') && !hasGenre(a, 'Action') && hasTag(a, 'Cute Girls Doing Cute Things', 70))))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'slice-school-clubs',
    pack: 'slice',
    topicGroup: 'tag:school-club',
    prompt: 'Name an anime focused on a school club',
    hint: 'Literature club, music club, sports club, SOS Brigade, etc.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasTag(a, 'School Club', 65))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'slice-comedies',
    pack: 'slice',
    topicGroup: 'genre:comedy',
    prompt: 'Name a comedy anime',
    hint: 'Shows with Comedy as a central genre.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasGenre(a, 'Comedy') && !hasGenre(a, 'Horror'))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'slice-food-anime',
    pack: 'slice',
    topicGroup: 'tag:food',
    prompt: 'Name an anime heavily focused on food, cooking, or restaurants',
    hint: 'Cooking battles, dungeon cuisine, bakeries, or cozy restaurants.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Food', 70) || hasTag(a, 'Cooking', 60)))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'slice-magical-girl',
    pack: 'slice',
    topicGroup: 'tag:mahou-shoujo',
    prompt: 'Name a Magical Girl (Mahou Shoujo) anime',
    hint: 'Series featuring magical girl transformations, wands, or contracts.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasGenre(a, 'Mahou Shoujo') || hasTag(a, 'Mahou Shoujo', 60)))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'slice-high-school-setting',
    pack: 'slice',
    topicGroup: 'tag:school',
    prompt: 'Name a slice-of-life or romance anime set mainly in a school',
    hint: 'Classic or modern school life/romcom/drama shows.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasTag(a, 'School', 70) && (hasGenre(a, 'Slice of Life') || hasGenre(a, 'Romance')))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'slice-college-or-adult-cast',
    pack: 'slice',
    topicGroup: 'tag:adult-cast',
    prompt: 'Name an anime whose main cast consists primarily of adults or college students',
    hint: 'Workplace, college, or adult-cast anime.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Primarily Adult Cast', 65) || hasTag(a, 'College', 65)))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'slice-anime-with-kids',
    pack: 'slice',
    topicGroup: 'tag:parenthood',
    prompt: 'Name an anime centered around parenting, childcare, or family',
    hint: 'Found family, babysitting, single parents, or adoptive guardians.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Parenthood', 60) || hasTag(a, 'Adoption', 60) || hasTag(a, 'Family Life', 75)))
        .map((a) => toAnimeCandidate(a))
  },
  {
    id: 'slice-12-episode-gems',
    pack: 'slice',
    topicGroup: 'format:one-cour',
    prompt: 'Name a famous 1-cour (10–13 episode) anime season or series',
    hint: 'Beloved short series or seasons with 10 to 13 episodes.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && a.format === 'TV' && a.episodes >= 10 && a.episodes <= 13)
        .map((a) => toAnimeCandidate(a))
  },

  // ================= CHARACTER & TRAIT QUERIES =================
  {
    id: 'char-white-hair',
    pack: 'characters',
    topicGroup: 'trait:hair',
    prompt: 'Name a famous white- or silver-haired anime character',
    hint: 'Characters iconically known for white or silver hair.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'hairColor');
          if (t && t.hairColor !== null) return t.hairColor === 'white';
          return descriptionIncludes(c, /\b(white|silver)[-\s]+hair/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-green-hair',
    pack: 'characters',
    topicGroup: 'trait:hair',
    prompt: 'Name a green-haired anime character',
    hint: 'Bright emerald, moss, lime, or teal-green hair counts!',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'hairColor');
          if (t && t.hairColor !== null) return t.hairColor === 'green';
          return descriptionIncludes(c, /\bgreen[-\s]+hair/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-pink-hair',
    pack: 'characters',
    topicGroup: 'trait:hair',
    prompt: 'Name a pink-haired anime character',
    hint: 'Bubblegum, rose, pastel, or magenta-pink haired characters.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'hairColor');
          if (t && t.hairColor !== null) return t.hairColor === 'pink';
          return descriptionIncludes(c, /\bpink[-\s]+hair/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'slice-blue-hair',
    pack: 'characters',
    topicGroup: 'trait:hair',
    prompt: 'Name a blue-haired anime character',
    hint: 'Navy, cyan, sky-blue, or teal-blue hair.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'hairColor');
          if (t && t.hairColor !== null) return t.hairColor === 'blue';
          return descriptionIncludes(c, /\bblue[-\s]+hair/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-red-hair',
    pack: 'characters',
    topicGroup: 'trait:hair',
    prompt: 'Name a red-haired anime character',
    hint: 'Crimson, scarlet, or fiery red hair.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'hairColor');
          if (t && t.hairColor !== null) return t.hairColor === 'red';
          return descriptionIncludes(c, /\b(red|crimson|scarlet)[-\s]+hair/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-blonde',
    pack: 'characters',
    topicGroup: 'trait:hair',
    prompt: 'Name a blonde-haired anime character',
    hint: 'Natural or dyed blonde/golden-haired anime characters.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'hairColor');
          if (t && t.hairColor !== null) return t.hairColor === 'blonde';
          return descriptionIncludes(c, /\b(blonde|blond|golden)[-\s]+hair/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-bald',
    pack: 'characters',
    topicGroup: 'trait:hair',
    prompt: 'Name a bald or shaved-head anime character',
    hint: 'Iconically bald fighters, monks, villains, or dads.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'hairColor');
          if (t && t.hairColor !== null) return t.hairColor === 'bald';
          return descriptionIncludes(c, /\b(bald|shaved head)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-sensei-glasses',
    pack: 'characters',
    topicGroup: 'trait:visual',
    prompt: 'Name an anime character who wears glasses',
    hint: 'Characters whose signature look includes eyeglasses or sunglasses.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'visual');
          if (t) return (t.visual || []).includes('glasses');
          return descriptionIncludes(c, /\b(glasses|spectacles|sunglasses)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-masked',
    pack: 'characters',
    topicGroup: 'trait:visual',
    prompt: 'Name an anime character famous for wearing a mask',
    hint: 'Characters who cover their face for a significant part of their series.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'visual');
          if (t) return (t.visual || []).includes('mask');
          return descriptionIncludes(c, /\bwears a mask\b|\bmasked\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'shonen-chainsaw-public-safety',
    pack: 'characters',
    topicGroup: 'trait:visual',
    prompt: 'Name a character with an iconic scar on their face in anime',
    hint: 'Visible facial scars (eye, cheek, forehead, nose bridge).',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'visual');
          if (t) return (t.visual || []).includes('face_scar');
          return descriptionIncludes(c, /\bscar\b.*\b(face|eye|cheek|forehead)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-swordsmen',
    pack: 'characters',
    topicGroup: 'trait:visual',
    prompt: 'Name a blind or one-eyed fighter in anime',
    hint: 'Characters missing an eye or sight who are famously skilled.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'visual');
          if (t) return (t.visual || []).includes('eyepatch_or_blind');
          return descriptionIncludes(c, /\b(eyepatch|blind|one-eyed|missing.*eye)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-special-eyes',
    pack: 'characters',
    topicGroup: 'trait:visual',
    prompt: 'Name an anime character known for special eyes or ocular powers',
    hint: 'Dojutsu, Geass, Mystic Eyes, Scarlet Eyes, Six Eyes, etc.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'visual');
          if (t) return (t.visual || []).includes('special_eyes');
          return descriptionIncludes(c, /\b(sharingan|rinnegan|byakugan|geass|mystic eyes|scarlet eyes|six eyes)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-mentors',
    pack: 'characters',
    topicGroup: 'trait:archetype',
    prompt: 'Name an iconic anime mentor or sensei',
    hint: 'Teachers, masters, or senseis who trained a protagonist.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'archetype');
          if (t) return (t.archetype || []).includes('mentor');
          return descriptionIncludes(c, /\b(mentor|sensei|teacher|master who trained)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-iconic-villains',
    pack: 'characters',
    topicGroup: 'trait:archetype',
    prompt: 'Name a major anime villain or antagonist',
    hint: 'Primary antagonists from any anime series or film.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'archetype');
          if (t) return (t.archetype || []).includes('villain');
          return descriptionIncludes(c, /\b(main antagonist|primary antagonist|villain)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-antiheroes',
    pack: 'characters',
    topicGroup: 'trait:archetype',
    prompt: 'Name a morally grey anime protagonist or anti-hero',
    hint: 'Lead characters who cross moral lines, kill, or prioritize vengeance.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'archetype');
          if (t) return (t.archetype || []).includes('antihero');
          return descriptionIncludes(c, /\b(anti-hero|antihero|vigilante)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-overpowered-mc',
    pack: 'scifi',
    topicGroup: 'trait:archetype',
    prompt: 'Name an intentionally overpowered ("OP") anime character',
    hint: 'Characters famous for overwhelming strength compared to their verse.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'archetype');
          if (t) return (t.archetype || []).includes('overpowered');
          return descriptionIncludes(c, /\b(overpowered|strongest|invincible|unmatched power)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-mascots',
    pack: 'characters',
    topicGroup: 'trait:archetype',
    prompt: 'Name a cute anime animal mascot or companion creature',
    hint: 'Talking pets, familiars, or small non-human companions.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'archetype');
          if (t) return (t.archetype || []).includes('mascot');
          return descriptionIncludes(c, /\b(mascot|familiar|companion creature)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-cooks',
    pack: 'characters',
    topicGroup: 'trait:archetype',
    prompt: 'Name an anime character famous for cooking or being a chef',
    hint: 'Chefs, bakers, tavern cooks, or culinary specialists in anime.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'archetype');
          if (t) return (t.archetype || []).includes('chef');
          return descriptionIncludes(c, /\b(chef|cook|culinary|patissier)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'slice-anime-pets-and-dragons',
    pack: 'characters',
    topicGroup: 'trait:archetype',
    prompt: 'Name an anime dragon or dragon-like character',
    hint: "True dragons, dragon slayers' dragons, or dragon spirits.",
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'archetype');
          if (t) return (t.archetype || []).includes('dragon');
          return descriptionIncludes(c, /\bdragon\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-siblings',
    pack: 'characters',
    topicGroup: 'trait:archetype',
    prompt: 'Name a character from a famous pair of anime siblings',
    hint: 'Biological or adoptive brothers/sisters central to their anime.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getValidTrait(traits, c.id, 'archetype');
          if (t) return (t.archetype || []).includes('sibling_pair');
          return descriptionIncludes(c, /\b(older brother|younger brother|older sister|younger sister|twin)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-female-protags',
    pack: 'characters',
    topicGroup: 'char:female-lead',
    prompt: 'Name a female lead protagonist of an anime series',
    hint: 'Female characters who serve as a MAIN character in their anime.',
    query: (entities) =>
      entities.characters
        .filter(
          (c) =>
            c.gender === 'Female' &&
            (c.favourites || 0) >= 250 &&
            Object.values(c.rolesByAnime || {}).includes('MAIN')
        )
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-non-human-mc',
    pack: 'characters',
    topicGroup: 'trait:non-human-mc',
    prompt: 'Name an anime whose main protagonist is NOT a human',
    hint: 'Slimes, skeletons, elves, vampires, androids, animals, spirits, etc.',
    query: (entities, traits) => {
      const animeById = new Map((entities.anime || []).map((a) => [a.id, a]));
      const byRootId = new Map();

      // Primary source: MAIN characters tagged non_human in traits.json
      for (const c of entities.characters || []) {
        const t = getValidTrait(traits, c.id, 'visual');
        const isNonHuman = t && (t.visual || []).includes('non_human');
        if (!isNonHuman) continue;

        for (const [aidStr, role] of Object.entries(c.rolesByAnime || {})) {
          if (role !== 'MAIN') continue;
          const anime = animeById.get(Number(aidStr));
          if (!anime) continue;
          const root = animeById.get(anime.franchiseRootId) || anime;
          if (!byRootId.has(root.id)) {
            byRootId.set(root.id, toAnimeCandidate(root, c.aliases));
          } else {
            const cur = byRootId.get(root.id);
            cur.aliases = Array.from(new Set([...cur.aliases, ...(c.aliases || [])]));
          }
        }
      }

      // Fallback to valid AniList non-human tags on root anime when traits are unavailable/sparse
      if (byRootId.size < 15) {
        for (const a of entities.anime || []) {
          if (a.isSequel) continue;
          if (NON_HUMAN_ANIME_TAGS.some((tag) => hasTag(a, tag, 45))) {
            if (!byRootId.has(a.id)) {
              byRootId.set(a.id, toAnimeCandidate(a));
            }
          }
        }
      }

      return Array.from(byRootId.values());
    }
  },
  {
    id: 'char-isekai-heroines',
    pack: 'scifi',
    topicGroup: 'genre:isekai',
    prompt: 'Name a female character from an isekai anime',
    hint: 'Heroines, goddesses, demon lords, or party members from isekai shows.',
    query: (entities) => {
      const isekaiIds = new Set(
        entities.anime.filter((a) => hasTag(a, 'Isekai', 60)).map((a) => a.id)
      );
      return entities.characters
        .filter((c) => c.gender === 'Female' && (c.animeIds || []).some((id) => isekaiIds.has(id)))
        .map((c) => toCharacterCandidate(c));
    }
  },
  {
    id: 'creators-ghibli-characters',
    pack: 'characters',
    topicGroup: 'studio:ghibli',
    prompt: 'Name a character from a Studio Ghibli film',
    hint: 'Humans, spirits, wizards, or creatures from any Ghibli movie.',
    query: (entities) => {
      const ghibliIds = new Set(
        entities.anime.filter((a) => hasStudio(a, 'ghibli')).map((a) => a.id)
      );
      return entities.characters
        .filter((c) => (c.animeIds || []).some((id) => ghibliIds.has(id)))
        .map((c) => toCharacterCandidate(c, true, true));
    }
  },
  {
    id: 'shonen-death-note-shinigami',
    pack: 'characters',
    topicGroup: 'franchise:death-note',
    prompt: 'Name a character from Death Note',
    hint: 'Detectives, Kira suspects, task force members, or Shinigami.',
    query: (entities) => {
      const ids = franchiseIds(entities, (a) => (a.aliases || []).includes('death note'));
      return entities.characters
        .filter((c) => (c.animeIds || []).some((id) => ids.has(id)))
        .map((c) => toCharacterCandidate(c, false, true));
    }
  },
  {
    id: 'shonen-aot-survey-corps',
    pack: 'shonen',
    topicGroup: 'franchise:aot',
    prompt: 'Name a character from Attack on Titan',
    hint: 'Soldiers, commanders, scouts, or Titan shifters in Attack on Titan.',
    query: (entities) => {
      const ids = franchiseIds(entities, (a) => (a.aliases || []).includes('attack on titan'));
      return entities.characters
        .filter((c) => (c.animeIds || []).some((id) => ids.has(id)))
        .map((c) => toCharacterCandidate(c, false, true));
    }
  },
  {
    id: 'shonen-blue-lock',
    pack: 'slice',
    topicGroup: 'franchise:blue-lock',
    prompt: 'Name a character from Blue Lock',
    hint: 'Strikers, coaches, or international players in Blue Lock.',
    query: (entities) => {
      const ids = franchiseIds(entities, (a) => (a.aliases || []).includes('blue lock'));
      return entities.characters
        .filter((c) => (c.animeIds || []).some((id) => ids.has(id)))
        .map((c) => toCharacterCandidate(c, false, true));
    }
  },
  {
    id: 'char-spy-x-family',
    pack: 'slice',
    topicGroup: 'franchise:spy-x-family',
    prompt: 'Name a character from Spy x Family',
    hint: 'Forger family, Eden Academy students/staff, WISE agents, or SSS.',
    query: (entities) => {
      const ids = franchiseIds(entities, (a) => (a.aliases || []).includes('spy x family'));
      return entities.characters
        .filter((c) => (c.animeIds || []).some((id) => ids.has(id)))
        .map((c) => toCharacterCandidate(c, false, true));
    }
  },
  {
    id: 'char-sensei-kaguya',
    pack: 'slice',
    topicGroup: 'franchise:kaguya',
    prompt: 'Name a character from Kaguya-sama: Love Is War',
    hint: 'Shuchiin Academy students, staff, or family members.',
    query: (entities) => {
      const ids = franchiseIds(entities, (a) => (a.aliases || []).some((al) => al.includes('kaguya sama')));
      return entities.characters
        .filter((c) => (c.animeIds || []).some((id) => ids.has(id)))
        .map((c) => toCharacterCandidate(c, false, true));
    }
  },
  {
    id: 'slice-isekai-quartet',
    pack: 'scifi',
    topicGroup: 'genre:isekai',
    prompt: 'Name a character from Konosuba, Re:Zero, Overlord, or Saga of Tanya the Evil',
    hint: 'Any character from the four main Isekai Quartet shows.',
    query: (entities) => {
      const ids = franchiseIds(entities, (a) =>
            (a.aliases || []).some((al) =>
              ['konosuba', 're zero', 'overlord', 'saga of tanya the evil'].includes(al)
            )
          );
      return entities.characters
        .filter((c) => (c.animeIds || []).some((id) => ids.has(id)))
        .map((c) => toCharacterCandidate(c, true, true));
    }
  }
];

/**
 * Procedural compound question templates.
 * Only emitted if the resulting answer pool has >= 25 valid answers!
 */
export function generateProceduralQuestions(entities, traits = null, minPoolSize = 25) {
  const emitted = [];
  const allAnime = entities.anime || [];
  const rootAnime = allAnime.filter((a) => !a.isSequel);

  // 1. [Genre] + [Era]
  const genreEraTemplates = [
    { id: 'proc-romance-pre2015', pack: 'slice', topicGroup: 'genre:romance', genre: 'Romance', maxYear: 2014, prompt: 'Name a Romance anime that aired before 2015', hint: 'Any season or movie from 2014 or earlier counts.' },
    { id: 'proc-action-2000s', pack: 'shonen', topicGroup: 'genre:action', genre: 'Action', minYear: 2000, maxYear: 2009, prompt: 'Name an Action anime that aired in the 2000s', hint: 'Any season or movie from 2000–2009 counts.' },
    { id: 'proc-comedy-modern', pack: 'slice', topicGroup: 'genre:comedy', genre: 'Comedy', minYear: 2018, prompt: 'Name a Comedy anime that aired in 2018 or newer', hint: 'Any season or movie from 2018 on counts.' },
    { id: 'proc-scifi-pre2010', pack: 'scifi', topicGroup: 'genre:scifi', genre: 'Sci-Fi', maxYear: 2009, prompt: 'Name a Sci-Fi anime that aired before 2010', hint: 'Any season or movie from 2009 or earlier counts.' },
    { id: 'proc-fantasy-2010s', pack: 'scifi', topicGroup: 'genre:fantasy', genre: 'Fantasy', minYear: 2010, maxYear: 2019, prompt: 'Name a Fantasy anime that aired in the 2010s', hint: 'Any season or movie from 2010–2019 counts.' }
  ];

  for (const tpl of genreEraTemplates) {
    const matches = rootAnime
      .filter((a) => {
        return hasGenre(a, tpl.genre) && airedIn(a, tpl.minYear || 0, tpl.maxYear || 2099);
      })
      .map((a) => toAnimeCandidate(a));
    if (matches.length >= minPoolSize) {
      emitted.push({
        id: tpl.id,
        pack: tpl.pack,
        topicGroup: tpl.topicGroup,
        prompt: tpl.prompt,
        hint: tpl.hint,
        candidates: matches
      });
    }
  }

  // 2. [Studio] + [Format] (without proc-madhouse-tv which duplicated creators-madhouse)
  const studioFormatTemplates = [
    { id: 'proc-a1-tv', pack: 'creators', topicGroup: 'studio:a1', studio: 'a-1 pictures', format: 'TV', prompt: 'Name a TV anime animated by A-1 Pictures', hint: 'TV series produced by A-1 Pictures.' },
    { id: 'proc-production-ig-tv', pack: 'creators', topicGroup: 'studio:ig', studio: 'production i.g', format: 'TV', prompt: 'Name a TV anime animated by Production I.G', hint: 'TV series produced by Production I.G.' },
    { id: 'proc-cloverworks-tv', pack: 'creators', topicGroup: 'studio:cloverworks', studio: 'cloverworks', format: 'TV', prompt: 'Name a TV anime animated by CloverWorks', hint: 'TV series produced by CloverWorks.' },
    { id: 'proc-toei-tv', pack: 'creators', topicGroup: 'studio:toei', studio: 'toei animation', format: 'TV', prompt: 'Name a TV anime animated by Toei Animation', hint: 'TV series produced by Toei Animation.' }
  ];

  for (const tpl of studioFormatTemplates) {
    const matches = dedupeByFranchise(
      allAnime.filter((a) => a.format === tpl.format && hasStudio(a, tpl.studio)),
      allAnime
    );
    if (matches.length >= minPoolSize) {
      emitted.push({
        id: tpl.id,
        pack: tpl.pack,
        topicGroup: tpl.topicGroup,
        prompt: tpl.prompt,
        hint: tpl.hint,
        candidates: matches
      });
    }
  }

  // 3. [Voice Actor] — top Japanese Seiyuu with >= 25 characters in entities
  const charById = new Map((entities.characters || []).map((c) => [c.id, c]));
  const topStaff = (entities.staff || [])
    .filter((s) => (s.characterIds || []).length >= minPoolSize)
    .slice(0, 6);

  for (const va of topStaff) {
    const chars = va.characterIds
      .map((cid) => charById.get(cid))
      .filter((c) => c && !/narrat/i.test(c.name))
      .map((c) => toCharacterCandidate(c, true, false));
    if (chars.length >= minPoolSize) {
      const slug = normalizeAlias(va.name).replace(/\s+/g, '-');
      emitted.push({
        id: `proc-seiyuu-${slug}`,
        pack: 'creators',
        topicGroup: 'seiyuu',
        prompt: `Name an anime character voiced by ${va.name}`,
        hint: `Japanese seiyuu roles voiced by ${va.name}.`,
        candidates: chars
      });
    }
  }

  // 4. [Letter constraint] + [Genre/Tag]
  const letterTemplates = [
    { id: 'proc-action-letter-s', pack: 'shonen', topicGroup: 'letter:s', letter: 's', genre: 'Action', prompt: 'Name an Action anime starting with the letter S', hint: 'English or Romaji title starting with S.' },
    { id: 'proc-romance-letter-k', pack: 'slice', topicGroup: 'letter:k', letter: 'k', genre: 'Romance', prompt: 'Name a Romance anime starting with the letter K', hint: 'English or Romaji title starting with K.' },
    { id: 'proc-fantasy-letter-a', pack: 'scifi', topicGroup: 'letter:a', letter: 'a', genre: 'Fantasy', prompt: 'Name a Fantasy anime starting with the letter A', hint: 'English or Romaji title starting with A.' },
    { id: 'proc-isekai-letter-r', pack: 'scifi', topicGroup: 'genre:isekai', letter: 'r', tag: 'Isekai', prompt: 'Name an Isekai anime starting with the letter R', hint: 'English or Romaji title starting with R.' }
  ];

  for (const tpl of letterTemplates) {
    const matches = rootAnime
      .filter((a) => {
        if (tpl.genre && !hasGenre(a, tpl.genre)) return false;
        if (tpl.tag && !hasTag(a, tpl.tag, 60)) return false;
        const eng = (a.titleEnglish || '').trim().toLowerCase();
        const rom = (a.titleRomaji || '').trim().toLowerCase();
        return eng.startsWith(tpl.letter) || rom.startsWith(tpl.letter);
      })
      .map((a) => {
        const shown = [a.titleEnglish, a.titleRomaji].find((x) => (x || '').trim().toLowerCase().startsWith(tpl.letter));
        const aliases = (a.aliases || []).filter((al) => al.startsWith(tpl.letter));
        return { ...toAnimeCandidate(a), canonical: shown, aliases };
      });
    if (matches.length >= minPoolSize) {
      emitted.push({
        id: tpl.id,
        pack: tpl.pack,
        topicGroup: tpl.topicGroup,
        prompt: tpl.prompt,
        hint: tpl.hint,
        candidates: matches
      });
    }
  }

  return emitted;
}
