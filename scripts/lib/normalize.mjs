/**
 * Shared alias & text normalization utilities for AniList entities and compiler.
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

const GENERIC_SHORT_TOKENS = new Set([
  'the', 'and', 'for', 'one', 'two', 'red', 'blue', 'black', 'white', 'dark',
  'gold', 'zero', 'star', 'king', 'queen', 'girl', 'boy', 'man', 'son', 'mr',
  'ms', 'dr', 'jin', 'ken', 'kai', 'ren', 'rei', 'mai', 'yui', 'ryo', 'sato',
  'ito', 'tanaka', 'suzuki', 'takahashi', 'yamamoto', 'nakamura', 'kobayashi',
  'yoshida', 'yamada', 'sasaki', 'kudo', 'mori', 'hayashi', 'shimizu', 'akira',
  'haruka', 'sakura', 'yuki', 'yuu', 'nao', 'ai', 'rin', 'shin', 'han', 'lee',
  'kim', 'park', 'tan', 'lin', 'chen', 'wang'
]);

/**
 * Clean safe anime title aliases (English, Romaji, safe synonyms, acronyms).
 */
export function generateAnimeAliases(media) {
  const set = new Set();
  const add = (raw) => {
    const clean = normalizeAlias(raw);
    if (!clean || clean.length < 2) return;
    set.add(clean);
    const noSub = normalizeAlias(String(raw).split(/[:\-–—]/)[0]);
    if (noSub && noSub.length >= 4) set.add(noSub);
  };

  if (media.title?.english) add(media.title.english);
  if (media.title?.romaji) add(media.title.romaji);
  if (Array.isArray(media.synonyms)) {
    for (const syn of media.synonyms) {
      // Skip non-Latin or overly verbose synonyms
      if (!syn || !/[a-zA-Z]/.test(syn)) continue;
      if (syn.length > 60) continue;
      add(syn);
    }
  }

  // Generate safe acronym for multi-word titles >= 3 words (e.g., "Attack on Titan" -> "aot")
  for (const title of [media.title?.english, media.title?.romaji]) {
    if (!title) continue;
    const words = normalizeAlias(title).split(' ').filter(Boolean);
    if (words.length >= 3 && words.length <= 6) {
      const acro = words.map((w) => w[0]).join('');
      if (acro.length >= 3 && !GENERIC_SHORT_TOKENS.has(acro)) {
        set.add(acro);
      }
    }
  }

  return Array.from(set);
}

/**
 * Clean safe character aliases (Western/Japanese order, official nicknames,
 * and optional single-name tokens when unambiguous).
 */
export function generateCharacterAliases(charNode, tokenFrequency = null) {
  const set = new Set();
  const add = (raw) => {
    const clean = normalizeAlias(raw);
    if (clean && clean.length >= 2) set.add(clean);
  };

  const full = charNode.name?.full || '';
  add(full);

  const parts = normalizeAlias(full).split(' ').filter(Boolean);
  if (parts.length === 2) {
    // Reversed Western/Japanese order ("Itachi Uchiha" <-> "Uchiha Itachi")
    add(`${parts[1]} ${parts[0]}`);
  }

  if (Array.isArray(charNode.name?.alternative)) {
    for (const alt of charNode.name.alternative) {
      if (!alt || !/[a-zA-Z]/.test(alt)) continue;
      const norm = normalizeAlias(alt);
      if (norm.length >= 3 && !GENERIC_SHORT_TOKENS.has(norm)) {
        set.add(norm);
      }
    }
  }

  // Single-name shortcut only when >= 4 chars, not generic, and rare enough globally
  for (const tok of parts) {
    if (tok.length < 4) continue;
    if (GENERIC_SHORT_TOKENS.has(tok)) continue;
    if (tokenFrequency && (tokenFrequency.get(tok) || 0) > 2) continue;
    set.add(tok);
  }

  return Array.from(set);
}

export function stripHtmlDescription(desc) {
  if (!desc || typeof desc !== 'string') return '';
  return desc
    .replace(/~!.*?!~/gs, '') // Strip AniList spoilers ~! ... !~
    .replace(/<[^>]+>/g, ' ')
    .replace(/__|\*\*|~~/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
