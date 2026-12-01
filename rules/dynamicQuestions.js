import { normalizeAlias, stripParenthetical } from '../scripts/lib/normalize.mjs';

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

function animePop(anime) {
  return Math.log1p(anime.popularity || 0);
}

function charPop(char) {
  return 0.7 * Math.log1p(char.favourites || 0) + 0.3 * Math.log1p(char.animePopularity || 0);
}

function toAnimeCandidate(anime) {
  return {
    canonical: anime.canonical,
    aliases: anime.aliases || [normalizeAlias(anime.canonical)],
    pop: animePop(anime),
    entityId: anime.id,
    entityType: 'anime'
  };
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
    entityId: char.id,
    entityType: 'character'
  };
}

function buildFranchiseEpisodeTotals(animeList) {
  const totals = new Map();
  for (const a of animeList) {
    const root = a.franchiseRootId || a.id;
    totals.set(root, (totals.get(root) || 0) + (a.episodes || 0));
  }
  return totals;
}

function getTrait(traits, charId) {
  return traits?.characters?.[String(charId)] || null;
}

function descriptionIncludes(char, regex) {
  return regex.test(char.description || '');
}

/**
 * Core declarative dynamic rules (migrated from hardcoded questions.js).
 */
export const DYNAMIC_RULES = [
  // ================= STUDIOS & CREATORS =================
  {
    id: 'creators-studios',
    pack: 'creators',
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
    prompt: 'Name a Studio Ghibli animated film',
    hint: 'Feature films produced by Studio Ghibli.',
    query: (entities) =>
      entities.anime
        .filter((a) => hasStudio(a, 'ghibli') && a.format === 'MOVIE')
        .map(toAnimeCandidate)
  },
  {
    id: 'creators-mappa-anime',
    pack: 'creators',
    prompt: 'Name an anime produced/animated by studio MAPPA',
    hint: 'TV anime or anime films animated by MAPPA.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasStudio(a, 'mappa'))
        .map(toAnimeCandidate)
  },
  {
    id: 'creators-kyoani',
    pack: 'creators',
    prompt: 'Name an anime produced by Kyoto Animation (KyoAni)',
    hint: 'TV series or films animated by Kyoto Animation.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasStudio(a, 'kyoto animation'))
        .map(toAnimeCandidate)
  },
  {
    id: 'creators-ufotable',
    pack: 'creators',
    prompt: 'Name an anime animated by studio Ufotable',
    hint: 'TV series, OVAs, or films animated by Ufotable.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasStudio(a, 'ufotable'))
        .map(toAnimeCandidate)
  },
  {
    id: 'creators-madhouse',
    pack: 'creators',
    prompt: 'Name an anime produced by studio Madhouse',
    hint: 'TV anime or films animated by Madhouse.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasStudio(a, 'madhouse'))
        .map(toAnimeCandidate)
  },
  {
    id: 'creators-bones',
    pack: 'creators',
    prompt: 'Name an anime produced by Studio Bones',
    hint: 'Series or films animated by Studio Bones.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (a.studioNames || []).some((s) => s.toLowerCase() === 'bones'))
        .map(toAnimeCandidate)
  },
  {
    id: 'creators-kyoto-or-wit',
    pack: 'creators',
    prompt: 'Name an anime animated by Wit Studio',
    hint: 'TV anime or films produced by Wit Studio.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasStudio(a, 'wit studio'))
        .map(toAnimeCandidate)
  },
  {
    id: 'creators-trigger',
    pack: 'creators',
    prompt: 'Name an anime produced by Studio Trigger',
    hint: 'TV anime, ONA, or films animated by Trigger.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (a.studioNames || []).some((s) => s.toLowerCase() === 'trigger'))
        .map(toAnimeCandidate)
  },
  {
    id: 'creators-non-ghibli-movies',
    pack: 'creators',
    prompt: 'Name a standalone anime movie (NOT Studio Ghibli)',
    hint: 'Theatrical anime films not animated by Studio Ghibli and not sequels.',
    query: (entities) =>
      entities.anime
        .filter((a) => a.format === 'MOVIE' && !a.isSequel && !hasStudio(a, 'ghibli'))
        .map(toAnimeCandidate)
  },
  {
    id: 'creators-light-novels',
    pack: 'scifi',
    prompt: 'Name an anime adapted from a Light Novel',
    hint: 'Series whose original source material is a Japanese light novel.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && a.source === 'LIGHT_NOVEL')
        .map(toAnimeCandidate)
  },
  {
    id: 'creators-video-game-adaptations',
    pack: 'creators',
    prompt: 'Name an anime adapted from a video game',
    hint: 'Based on an RPG, action game, gacha, or arcade game.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && a.source === 'VIDEO_GAME')
        .map(toAnimeCandidate)
  },
  {
    id: 'creators-chinese-donghua-or-korean-manhwa',
    pack: 'creators',
    prompt: 'Name an anime adapted from a Korean webtoon/manhwa or Chinese story',
    hint: 'Animated adaptations originally from Korean manhwa/webtoons or Chinese donghua.',
    query: (entities) =>
      entities.anime
        .filter(
          (a) =>
            !a.isSequel &&
            (['MANHWA', 'WEB_NOVEL', 'COMIC'].includes(a.source) ||
              hasTag(a, 'Manhwa') ||
              hasTag(a, 'Chinese Animation'))
        )
        .map(toAnimeCandidate)
  },
  {
    id: 'creators-short-titles',
    pack: 'creators',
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
        .map(toAnimeCandidate)
  },
  {
    id: 'creators-100-plus-episodes',
    pack: 'shonen',
    prompt: 'Name an anime series with MORE than 100 episodes',
    hint: 'Long-running series (single run or combined franchise > 100 episodes).',
    query: (entities) => {
      const totals = buildFranchiseEpisodeTotals(entities.anime);
      return entities.anime
        .filter((a) => !a.isSequel && ((a.episodes || 0) > 100 || (totals.get(a.id) || 0) > 100))
        .map(toAnimeCandidate);
    }
  },
  {
    id: 'creators-2024-2025-hits',
    pack: 'creators',
    prompt: 'Name a popular anime that premiered (Season 1) in 2023 or 2024',
    hint: 'Brand-new TV series whose first season debuted in 2023 or 2024.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && a.format === 'TV' && (a.seasonYear === 2023 || a.seasonYear === 2024))
        .map(toAnimeCandidate)
  },
  {
    id: 'scifi-anime-on-netflix-originals',
    pack: 'creators',
    prompt: 'Name a 2020s anime breakout hit (2020 or newer)',
    hint: 'Major 2020s anime series or films.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && a.seasonYear >= 2020 && a.popularity >= 50000)
        .map(toAnimeCandidate)
  },
  {
    id: 'creators-japanese-seiyuu',
    pack: 'creators',
    prompt: 'Name a legendary Japanese anime voice actor (Seiyuu)',
    hint: 'Well-known Japanese voice actors (e.g. Kenjiro Tsuda, Hiroshi Kamiya, Kana Hanazawa).',
    query: (entities) =>
      (entities.staff || [])
        .filter((s) => (s.characterIds || []).length >= 2)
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
    prompt: 'Name an isekai anime (reincarnated or transported to another world)',
    hint: 'Protagonist is summoned, reincarnated, or trapped in another world.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasTag(a, 'Isekai', 40))
        .map(toAnimeCandidate)
  },
  {
    id: 'scifi-mecha',
    pack: 'scifi',
    prompt: 'Name a mecha anime featuring giant piloted robots',
    hint: 'Series centered around piloted giant robots or mechs.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasGenre(a, 'Mecha'))
        .map(toAnimeCandidate)
  },
  {
    id: 'scifi-time-travel',
    pack: 'scifi',
    prompt: 'Name an anime involving time travel or time loops',
    hint: 'Characters jumping back/forward in time or reliving loops.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Time Manipulation', 35) || hasTag(a, 'Time Loop', 35)))
        .map(toAnimeCandidate)
  },
  {
    id: 'scifi-seinen',
    pack: 'scifi',
    prompt: 'Name a seinen anime (targeted at adult audiences)',
    hint: 'Adapted from seinen manga or tagged Seinen.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasTag(a, 'Seinen', 35))
        .map(toAnimeCandidate)
  },
  {
    id: 'scifi-cyberpunk',
    pack: 'scifi',
    prompt: 'Name a cyberpunk or dystopian sci-fi anime',
    hint: 'Futuristic tech, neon megacities, surveillance states, or cybernetics.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Cyberpunk', 35) || hasTag(a, 'Dystopian', 40)))
        .map(toAnimeCandidate)
  },
  {
    id: 'scifi-90s-classics',
    pack: 'scifi',
    prompt: 'Name an anime TV series that originally aired in the 1990s',
    hint: 'TV anime that started airing between 1990 and 1999.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && a.format === 'TV' && a.seasonYear >= 1990 && a.seasonYear <= 1999)
        .map(toAnimeCandidate)
  },
  {
    id: 'scifi-anime-on-netflix-movies-or-ova',
    pack: 'scifi',
    prompt: 'Name a classic 1980s or earlier anime (pre-1990)',
    hint: 'TV series or films released in 1989 or earlier.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && a.seasonYear && a.seasonYear < 1990)
        .map(toAnimeCandidate)
  },
  {
    id: 'scifi-dark-fantasy',
    pack: 'scifi',
    prompt: 'Name a dark fantasy anime',
    hint: 'Grim, bloody, or bleak fantasy worlds with monsters, curses, or tragedy.',
    query: (entities) =>
      entities.anime
        .filter(
          (a) =>
            !a.isSequel &&
            hasGenre(a, 'Fantasy') &&
            (hasTag(a, 'Gore', 35) || hasTag(a, 'Tragedy', 45) || hasGenre(a, 'Horror'))
        )
        .map(toAnimeCandidate)
  },
  {
    id: 'scifi-space-anime',
    pack: 'scifi',
    prompt: 'Name an anime set primarily in outer space or across planets',
    hint: 'Space operas, bounty hunters, astronauts, or interplanetary crews.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Space', 40) || hasTag(a, 'Space Opera', 35)))
        .map(toAnimeCandidate)
  },
  {
    id: 'scifi-death-games',
    pack: 'scifi',
    prompt: 'Name an anime featuring a survival or death game',
    hint: 'Characters forced to compete in lethal games or traps to survive.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Death Game', 35) || hasTag(a, 'Survival', 45)))
        .map(toAnimeCandidate)
  },
  {
    id: 'scifi-psychological',
    pack: 'scifi',
    prompt: 'Name a psychological thriller or mystery anime',
    hint: 'Mind games, detective mysteries, or psychological tension.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasGenre(a, 'Psychological') || hasGenre(a, 'Mystery')))
        .map(toAnimeCandidate)
  },
  {
    id: 'scifi-anime-on-earth-postapoc',
    pack: 'scifi',
    prompt: 'Name a post-apocalyptic anime',
    hint: 'Set after civilization collapsed (petrification, war, monsters, ecological ruin).',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasTag(a, 'Post-Apocalyptic', 40))
        .map(toAnimeCandidate)
  },
  {
    id: 'scifi-isekai-video-game',
    pack: 'scifi',
    prompt: 'Name an anime set inside a video game or virtual world',
    hint: 'Players trapped in, logging into, or reincarnated inside a game system.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Virtual World', 40) || hasTag(a, 'Video Games', 45)))
        .map(toAnimeCandidate)
  },
  {
    id: 'slice-sports',
    pack: 'slice',
    prompt: 'Name a sports anime',
    hint: 'Series centered on competitive athletics or sports teams.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasGenre(a, 'Sports'))
        .map(toAnimeCandidate)
  },
  {
    id: 'slice-romcom',
    pack: 'slice',
    prompt: 'Name a romance or romantic-comedy anime',
    hint: 'Series where romance or relationship comedy is a core focus.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasGenre(a, 'Romance'))
        .map(toAnimeCandidate)
  },
  {
    id: 'slice-music-band',
    pack: 'slice',
    prompt: 'Name an anime primarily about music, bands, or idols',
    hint: 'Playing instruments, forming bands, orchestras, or idol groups.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasGenre(a, 'Music') || hasTag(a, 'Band', 40) || hasTag(a, 'Idol', 40)))
        .map(toAnimeCandidate)
  },
  {
    id: 'slice-cozy-iyashikei',
    pack: 'slice',
    prompt: 'Name a cozy slice-of-life / "iyashikei" (healing) anime',
    hint: 'Relaxing, heartwarming shows like camping, rural life, or daily hangs.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Iyashikei', 35) || (hasGenre(a, 'Slice of Life') && !hasGenre(a, 'Drama'))))
        .map(toAnimeCandidate)
  },
  {
    id: 'slice-school-clubs',
    pack: 'slice',
    prompt: 'Name an anime focused on a school club',
    hint: 'Literature club, music club, sports club, SOS Brigade, etc.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasTag(a, 'School Club', 40))
        .map(toAnimeCandidate)
  },
  {
    id: 'slice-comedies',
    pack: 'slice',
    prompt: 'Name a comedy anime',
    hint: 'Shows with Comedy as a central genre.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasGenre(a, 'Comedy') && !hasGenre(a, 'Horror'))
        .map(toAnimeCandidate)
  },
  {
    id: 'slice-food-anime',
    pack: 'slice',
    prompt: 'Name an anime heavily focused on food, cooking, or restaurants',
    hint: 'Cooking battles, dungeon cuisine, bakeries, or cozy restaurants.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Food', 40) || hasTag(a, 'Cooking', 35)))
        .map(toAnimeCandidate)
  },
  {
    id: 'slice-magical-girl',
    pack: 'slice',
    prompt: 'Name a Magical Girl (Mahou Shoujo) anime',
    hint: 'Series featuring magical girl transformations, wands, or contracts.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasTag(a, 'Mahou Shoujo', 35))
        .map(toAnimeCandidate)
  },
  {
    id: 'slice-high-school-setting',
    pack: 'slice',
    prompt: 'Name a slice-of-life or romance anime set mainly in a school',
    hint: 'Classic or modern school life/romcom/drama shows.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasTag(a, 'School', 45) && (hasGenre(a, 'Slice of Life') || hasGenre(a, 'Romance')))
        .map(toAnimeCandidate)
  },
  {
    id: 'slice-college-or-adult-cast',
    pack: 'slice',
    prompt: 'Name an anime whose main cast consists primarily of adults or college students',
    hint: 'Workplace, college, or adult-cast anime.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Primarily Adult Cast', 45) || hasTag(a, 'College', 40)))
        .map(toAnimeCandidate)
  },
  {
    id: 'slice-anime-with-kids',
    pack: 'slice',
    prompt: 'Name an anime centered around parenting, childcare, or family',
    hint: 'Found family, babysitting, single parents, or adoptive guardians.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && (hasTag(a, 'Parenthood', 35) || hasTag(a, 'Found Family', 45) || hasTag(a, 'Family Life', 45)))
        .map(toAnimeCandidate)
  },
  {
    id: 'slice-12-episode-gems',
    pack: 'slice',
    prompt: 'Name a famous 1-cour (10–13 episode) anime season or series',
    hint: 'Beloved short series or seasons with 10 to 13 episodes.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && a.format === 'TV' && a.episodes >= 10 && a.episodes <= 13)
        .map(toAnimeCandidate)
  },

  // ================= CHARACTER & TRAIT QUERIES =================
  {
    id: 'char-white-hair',
    pack: 'characters',
    prompt: 'Name a famous white- or silver-haired anime character',
    hint: 'Characters iconically known for white or silver hair.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return t.hairColor === 'white';
          return descriptionIncludes(c, /\b(white|silver)[-\s]+hair/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-green-hair',
    pack: 'characters',
    prompt: 'Name a green-haired anime character',
    hint: 'Bright emerald, moss, lime, or teal-green hair counts!',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return t.hairColor === 'green';
          return descriptionIncludes(c, /\bgreen[-\s]+hair/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-pink-hair',
    pack: 'characters',
    prompt: 'Name a pink-haired anime character',
    hint: 'Bubblegum, rose, pastel, or magenta-pink haired characters.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return t.hairColor === 'pink';
          return descriptionIncludes(c, /\bpink[-\s]+hair/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'slice-blue-hair',
    pack: 'characters',
    prompt: 'Name a blue-haired anime character',
    hint: 'Navy, cyan, sky-blue, or teal-blue hair.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return t.hairColor === 'blue';
          return descriptionIncludes(c, /\bblue[-\s]+hair/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-red-hair',
    pack: 'characters',
    prompt: 'Name a red-haired anime character',
    hint: 'Crimson, scarlet, or fiery red hair.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return t.hairColor === 'red';
          return descriptionIncludes(c, /\b(red|crimson|scarlet)[-\s]+hair/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-blonde',
    pack: 'characters',
    prompt: 'Name a blonde-haired anime character',
    hint: 'Natural or dyed blonde/golden-haired anime characters.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return t.hairColor === 'blonde';
          return descriptionIncludes(c, /\b(blonde|blond|golden)[-\s]+hair/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-bald',
    pack: 'characters',
    prompt: 'Name a bald or shaved-head anime character',
    hint: 'Iconically bald fighters, monks, villains, or dads.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return t.hairColor === 'bald';
          return descriptionIncludes(c, /\b(bald|shaved head)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-sensei-glasses',
    pack: 'characters',
    prompt: 'Name an anime character who wears glasses',
    hint: 'Characters whose signature look includes eyeglasses or sunglasses.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return (t.visual || []).includes('glasses');
          return descriptionIncludes(c, /\b(glasses|spectacles|sunglasses)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-masked',
    pack: 'characters',
    prompt: 'Name an anime character famous for wearing a mask',
    hint: 'Characters who cover their face for a significant part of their series.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return (t.visual || []).includes('mask');
          return descriptionIncludes(c, /\bwears a mask\b|\bmasked\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'shonen-chainsaw-public-safety',
    pack: 'characters',
    prompt: 'Name a character with an iconic scar on their face in anime',
    hint: 'Visible facial scars (eye, cheek, forehead, nose bridge).',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return (t.visual || []).includes('face_scar');
          return descriptionIncludes(c, /\bscar\b.*\b(face|eye|cheek|forehead)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-swordsmen',
    pack: 'characters',
    prompt: 'Name a blind or one-eyed fighter in anime',
    hint: 'Characters missing an eye or sight who are famously skilled.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return (t.visual || []).includes('eyepatch_or_blind');
          return descriptionIncludes(c, /\b(eyepatch|blind|one-eyed|missing.*eye)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-special-eyes',
    pack: 'characters',
    prompt: 'Name an anime character known for special eyes or ocular powers',
    hint: 'Dojutsu, Geass, Mystic Eyes, Scarlet Eyes, Six Eyes, etc.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return (t.visual || []).includes('special_eyes');
          return descriptionIncludes(c, /\b(sharingan|rinnegan|byakugan|geass|mystic eyes|scarlet eyes|six eyes)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-mentors',
    pack: 'characters',
    prompt: 'Name an iconic anime mentor or sensei',
    hint: 'Teachers, masters, or senseis who trained a protagonist.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return (t.archetype || []).includes('mentor');
          return descriptionIncludes(c, /\b(mentor|sensei|teacher|master who trained)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-iconic-villains',
    pack: 'characters',
    prompt: 'Name a major anime villain or antagonist',
    hint: 'Primary antagonists from any anime series or film.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return (t.archetype || []).includes('villain');
          return descriptionIncludes(c, /\b(main antagonist|primary antagonist|villain)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-antiheroes',
    pack: 'characters',
    prompt: 'Name a morally grey anime protagonist or anti-hero',
    hint: 'Lead characters who cross moral lines, kill, or prioritize vengeance.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return (t.archetype || []).includes('antihero');
          return descriptionIncludes(c, /\b(anti-hero|antihero|vigilante)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-overpowered-mc',
    pack: 'scifi',
    prompt: 'Name an intentionally overpowered ("OP") anime character',
    hint: 'Characters famous for overwhelming strength compared to their verse.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return (t.archetype || []).includes('overpowered');
          return descriptionIncludes(c, /\b(overpowered|strongest|invincible|unmatched power)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-mascots',
    pack: 'characters',
    prompt: 'Name a cute anime animal mascot or companion creature',
    hint: 'Talking pets, familiars, or small non-human companions.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return (t.archetype || []).includes('mascot');
          return descriptionIncludes(c, /\b(mascot|familiar|companion creature)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-cooks',
    pack: 'characters',
    prompt: 'Name an anime character famous for cooking or being a chef',
    hint: 'Chefs, bakers, tavern cooks, or culinary specialists in anime.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return (t.archetype || []).includes('chef');
          return descriptionIncludes(c, /\b(chef|cook|culinary|patissier)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'slice-anime-pets-and-dragons',
    pack: 'characters',
    prompt: 'Name an anime dragon or dragon-like character',
    hint: 'True dragons, dragon slayers\' dragons, or dragon spirits.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return (t.archetype || []).includes('dragon');
          return descriptionIncludes(c, /\bdragon\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-siblings',
    pack: 'characters',
    prompt: 'Name a character from a famous pair of anime siblings',
    hint: 'Biological or adoptive brothers/sisters central to their anime.',
    query: (entities, traits) =>
      entities.characters
        .filter((c) => {
          const t = getTrait(traits, c.id);
          if (t) return (t.archetype || []).includes('sibling_pair');
          return descriptionIncludes(c, /\b(older brother|younger brother|older sister|younger sister|twin)\b/i);
        })
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-female-protags',
    pack: 'characters',
    prompt: 'Name a female lead protagonist of an anime series',
    hint: 'Female characters who serve as a MAIN character in their anime.',
    query: (entities) =>
      entities.characters
        .filter(
          (c) =>
            c.gender === 'Female' &&
            Object.values(c.rolesByAnime || {}).includes('MAIN')
        )
        .map((c) => toCharacterCandidate(c))
  },
  {
    id: 'char-non-human-mc',
    pack: 'characters',
    prompt: 'Name an anime whose main protagonist is NOT a human',
    hint: 'Slimes, skeletons, elves, vampires, androids, animals, spirits, etc.',
    query: (entities) =>
      entities.anime
        .filter((a) => !a.isSequel && hasTag(a, 'Non-human Protagonists', 35))
        .map(toAnimeCandidate)
  },
  {
    id: 'char-isekai-heroines',
    pack: 'scifi',
    prompt: 'Name a female character from an isekai anime',
    hint: 'Heroines, goddesses, demon lords, or party members from isekai shows.',
    query: (entities) => {
      const isekaiIds = new Set(
        entities.anime.filter((a) => hasTag(a, 'Isekai', 40)).map((a) => a.id)
      );
      return entities.characters
        .filter((c) => c.gender === 'Female' && (c.animeIds || []).some((id) => isekaiIds.has(id)))
        .map((c) => toCharacterCandidate(c));
    }
  },
  {
    id: 'creators-ghibli-characters',
    pack: 'characters',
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
    prompt: 'Name a character from Death Note',
    hint: 'Detectives, Kira suspects, task force members, or Shinigami.',
    query: (entities) => {
      const ids = new Set(
        entities.anime
          .filter((a) => (a.aliases || []).includes('death note'))
          .map((a) => a.id)
      );
      return entities.characters
        .filter((c) => (c.animeIds || []).some((id) => ids.has(id)))
        .map((c) => toCharacterCandidate(c, false, true));
    }
  },
  {
    id: 'shonen-aot-survey-corps',
    pack: 'shonen',
    prompt: 'Name a character from Attack on Titan',
    hint: 'Soldiers, commanders, scouts, or Titan shifters in Attack on Titan.',
    query: (entities) => {
      const ids = new Set(
        entities.anime
          .filter((a) => (a.aliases || []).includes('attack on titan'))
          .map((a) => a.id)
      );
      return entities.characters
        .filter((c) => (c.animeIds || []).some((id) => ids.has(id)))
        .map((c) => toCharacterCandidate(c, false, true));
    }
  },
  {
    id: 'shonen-blue-lock',
    pack: 'slice',
    prompt: 'Name a character from Blue Lock',
    hint: 'Strikers, coaches, or international players in Blue Lock.',
    query: (entities) => {
      const ids = new Set(
        entities.anime
          .filter((a) => (a.aliases || []).includes('blue lock'))
          .map((a) => a.id)
      );
      return entities.characters
        .filter((c) => (c.animeIds || []).some((id) => ids.has(id)))
        .map((c) => toCharacterCandidate(c, false, true));
    }
  },
  {
    id: 'char-spy-x-family',
    pack: 'slice',
    prompt: 'Name a character from Spy x Family',
    hint: 'Forger family, Eden Academy students/staff, WISE agents, or SSS.',
    query: (entities) => {
      const ids = new Set(
        entities.anime
          .filter((a) => (a.aliases || []).includes('spy x family'))
          .map((a) => a.id)
      );
      return entities.characters
        .filter((c) => (c.animeIds || []).some((id) => ids.has(id)))
        .map((c) => toCharacterCandidate(c, false, true));
    }
  },
  {
    id: 'char-sensei-kaguya',
    pack: 'slice',
    prompt: 'Name a character from Kaguya-sama: Love Is War',
    hint: 'Shuchiin Academy students, staff, or family members.',
    query: (entities) => {
      const ids = new Set(
        entities.anime
          .filter((a) => (a.aliases || []).some((al) => al.includes('kaguya sama')))
          .map((a) => a.id)
      );
      return entities.characters
        .filter((c) => (c.animeIds || []).some((id) => ids.has(id)))
        .map((c) => toCharacterCandidate(c, false, true));
    }
  },
  {
    id: 'slice-isekai-quartet',
    pack: 'scifi',
    prompt: 'Name a character from Konosuba, Re:Zero, Overlord, or Saga of Tanya the Evil',
    hint: 'Any character from the four main Isekai Quartet shows.',
    query: (entities) => {
      const ids = new Set(
        entities.anime
          .filter((a) =>
            (a.aliases || []).some((al) =>
              ['konosuba', 're zero', 'overlord', 'saga of tanya the evil'].includes(al)
            )
          )
          .map((a) => a.id)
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
  const rootAnime = (entities.anime || []).filter((a) => !a.isSequel);

  // 1. [Genre] + [Era]
  const genreEraTemplates = [
    { id: 'proc-romance-pre2015', pack: 'slice', genre: 'Romance', maxYear: 2014, prompt: 'Name a Romance anime released before 2015', hint: 'Root Romance anime that premiered in 2014 or earlier.' },
    { id: 'proc-action-2000s', pack: 'shonen', genre: 'Action', minYear: 2000, maxYear: 2009, prompt: 'Name an Action anime from the 2000s (2000–2009)', hint: 'Root Action anime that premiered between 2000 and 2009.' },
    { id: 'proc-comedy-modern', pack: 'slice', genre: 'Comedy', minYear: 2018, prompt: 'Name a Comedy anime from 2018 or newer', hint: 'Root Comedy anime that premiered in 2018 or later.' },
    { id: 'proc-scifi-pre2010', pack: 'scifi', genre: 'Sci-Fi', maxYear: 2009, prompt: 'Name a Sci-Fi anime released before 2010', hint: 'Root Sci-Fi anime that premiered in 2009 or earlier.' },
    { id: 'proc-fantasy-2010s', pack: 'scifi', genre: 'Fantasy', minYear: 2010, maxYear: 2019, prompt: 'Name a Fantasy anime from the 2010s (2010–2019)', hint: 'Root Fantasy anime that premiered between 2010 and 2019.' }
  ];

  for (const tpl of genreEraTemplates) {
    const matches = rootAnime
      .filter((a) => {
        if (!hasGenre(a, tpl.genre) || !a.seasonYear) return false;
        if (tpl.minYear && a.seasonYear < tpl.minYear) return false;
        if (tpl.maxYear && a.seasonYear > tpl.maxYear) return false;
        return true;
      })
      .map(toAnimeCandidate);
    if (matches.length >= minPoolSize) {
      emitted.push({ id: tpl.id, pack: tpl.pack, prompt: tpl.prompt, hint: tpl.hint, candidates: matches });
    }
  }

  // 2. [Studio] + [Format]
  const studioFormatTemplates = [
    { id: 'proc-madhouse-tv', pack: 'creators', studio: 'madhouse', format: 'TV', prompt: 'Name a TV anime animated by Madhouse', hint: 'TV series produced by studio Madhouse.' },
    { id: 'proc-a1-tv', pack: 'creators', studio: 'a-1 pictures', format: 'TV', prompt: 'Name a TV anime animated by A-1 Pictures', hint: 'TV series produced by A-1 Pictures.' },
    { id: 'proc-production-ig-tv', pack: 'creators', studio: 'production i.g', format: 'TV', prompt: 'Name a TV anime animated by Production I.G', hint: 'TV series produced by Production I.G.' },
    { id: 'proc-cloverworks-tv', pack: 'creators', studio: 'cloverworks', format: 'TV', prompt: 'Name a TV anime animated by CloverWorks', hint: 'TV series produced by CloverWorks.' },
    { id: 'proc-toei-tv', pack: 'creators', studio: 'toei animation', format: 'TV', prompt: 'Name a TV anime animated by Toei Animation', hint: 'TV series produced by Toei Animation.' }
  ];

  for (const tpl of studioFormatTemplates) {
    const matches = rootAnime
      .filter((a) => a.format === tpl.format && hasStudio(a, tpl.studio))
      .map(toAnimeCandidate);
    if (matches.length >= minPoolSize) {
      emitted.push({ id: tpl.id, pack: tpl.pack, prompt: tpl.prompt, hint: tpl.hint, candidates: matches });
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
      .filter(Boolean)
      .map((c) => toCharacterCandidate(c, true, false));
    if (chars.length >= minPoolSize) {
      const slug = normalizeAlias(va.name).replace(/\s+/g, '-');
      emitted.push({
        id: `proc-seiyuu-${slug}`,
        pack: 'creators',
        prompt: `Name an anime character voiced by ${va.name}`,
        hint: `Japanese seiyuu roles voiced by ${va.name}.`,
        candidates: chars
      });
    }
  }

  // 4. [Letter constraint] + [Genre/Tag]
  const letterTemplates = [
    { id: 'proc-action-letter-s', pack: 'shonen', letter: 's', genre: 'Action', prompt: 'Name an Action anime starting with the letter S', hint: 'English or Romaji title starting with S.' },
    { id: 'proc-romance-letter-k', pack: 'slice', letter: 'k', genre: 'Romance', prompt: 'Name a Romance anime starting with the letter K', hint: 'English or Romaji title starting with K.' },
    { id: 'proc-fantasy-letter-a', pack: 'scifi', letter: 'a', genre: 'Fantasy', prompt: 'Name a Fantasy anime starting with the letter A', hint: 'English or Romaji title starting with A.' },
    { id: 'proc-isekai-letter-r', pack: 'scifi', letter: 'r', tag: 'Isekai', prompt: 'Name an Isekai anime starting with the letter R', hint: 'English or Romaji title starting with R.' }
  ];

  for (const tpl of letterTemplates) {
    const matches = rootAnime
      .filter((a) => {
        if (tpl.genre && !hasGenre(a, tpl.genre)) return false;
        if (tpl.tag && !hasTag(a, tpl.tag, 40)) return false;
        const eng = (a.titleEnglish || '').trim().toLowerCase();
        const rom = (a.titleRomaji || '').trim().toLowerCase();
        return eng.startsWith(tpl.letter) || rom.startsWith(tpl.letter);
      })
      .map(toAnimeCandidate);
    if (matches.length >= minPoolSize) {
      emitted.push({ id: tpl.id, pack: tpl.pack, prompt: tpl.prompt, hint: tpl.hint, candidates: matches });
    }
  }

  return emitted;
}
