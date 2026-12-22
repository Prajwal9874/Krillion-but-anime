/**
 * Works out which show a player means when they type only part of its title ("revengers",
 * "alya hides her feelings in russian"), and which character "Erina from Food Wars" is.
 * It only answers when a single show or character fits. Anything unclear is left to the AI.
 */
import { normalizeText, damerauLevenshtein } from '../public/js/engine/matcher.js';

const SMALL_WORDS = new Set('a an the of in on to into and or for from with at by is it no wo ga ni de wa na my your his her their i you me we'.split(' '));
const SEASON_WORDS = new Set('season part movie film ova ona special specials final cour arc anime series tv show'.split(' '));

const wordsOf = (text) => normalizeText(text, true).split(' ').filter(Boolean);
const bigWords = (words) => words.filter((w) => !SMALL_WORDS.has(w) && !/^\d$/.test(w));
/** How many letters may be wrong in one word. */
const slack = (word) => (word.length >= 10 ? 2 : word.length >= 6 ? 1 : 0);

export function createTitleFinder(entities) {
  const anime = entities?.anime || [];

  // Seasons and movies share a title with their main series, so group them into one show
  const parent = new Map(anime.map((a) => [a.id, a.id]));
  const showOf = (id) => {
    while (parent.get(id) !== id) id = parent.get(id);
    return id;
  };
  const titles = new Map(); // full title -> ids
  const mainTitles = new Set(); // the English and romaji ones, without nicknames, translations and episode names
  const byWord = new Map(); // word -> titles using it
  const vague = new Set(SEASON_WORDS); // words that describe many shows, such as "school" or "basketball"
  for (const a of anime) {
    for (const name of [a.canonical, a.titleRomaji, ...(a.aliases || [])]) {
      const title = normalizeText(name, true);
      if (title.length < 2) continue;
      if (name === a.canonical || name === a.titleRomaji) mainTitles.add(title);
      if (!titles.has(title)) {
        titles.set(title, new Set());
        for (const w of new Set(title.split(' '))) {
          if (!byWord.has(w)) byWord.set(w, []);
          byWord.get(w).push(title);
        }
      }
      const ids = titles.get(title);
      // Short codes such as "sns" are shared by unrelated shows
      if (ids.size && title.length >= 6) parent.set(showOf(a.id), showOf([...ids][0]));
      ids.add(a.id);
    }
    for (const label of [...(a.genres || []), ...(a.themes || [])]) for (const w of wordsOf(label)) vague.add(w);
  }

  const showsFor = (title) => new Set([...(titles.get(title) || [])].map(showOf));

  /** Ids of the shows that fit best, grouped by show: Map(show -> ids). */
  function find(text, promptWords = []) {
    const typed = wordsOf(text);
    const exact = titles.get(typed.join(' '));
    const group = (ids) => {
      const out = new Map();
      for (const id of ids) out.set(showOf(id), [...(out.get(showOf(id)) || []), id]);
      return out;
    };
    if (exact) return group(exact);

    const words = [...new Set(bigWords(typed))];
    const tooVague = (w) => vague.has(w) || promptWords.includes(w);
    const telling = words.filter((w) => !tooVague(w));
    if (!telling.length || (words.length === 1 && words[0].length < 5)) return new Map();
    // With one telling word, it must be spelled right and be in a main title. More words may have small typos.
    const strict = telling.length === 1;
    const maxTypos = strict ? 0 : words.length === 2 ? 1 : 2;

    let fits = null; // title -> typos so far
    for (const w of words) {
      const next = new Map();
      const add = (known, typos) => {
        for (const title of byWord.get(known)) {
          if (strict && !mainTitles.has(title)) continue;
          // "Revengers" is most of its title; "dream" is just a word in a long one
          if (words.length === 1 && bigWords(title.split(' ')).length > 3) continue;
          const sum = (fits ? fits.get(title) ?? Infinity : 0) + typos;
          if (sum <= maxTypos && sum < (next.get(title) ?? Infinity)) next.set(title, sum);
        }
      };
      if (byWord.has(w)) add(w, 0);
      const limit = Math.min(maxTypos, slack(w));
      if (limit) {
        for (const known of byWord.keys()) {
          if (known === w || known[0] !== w[0] || Math.abs(known.length - w.length) > limit) continue;
          const typos = damerauLevenshtein(w, known);
          if (typos <= limit) add(known, typos);
        }
      }
      fits = next;
      if (!fits.size) return new Map();
    }
    const best = Math.min(...fits.values());
    return group([...fits].filter(([, typos]) => typos === best).flatMap(([title]) => [...titles.get(title)]));
  }

  /** The one show this text means, or null. */
  function onlyShow(text) {
    const found = find(text);
    return found.size === 1 ? [...found.keys()][0] : null;
  }

  const people = new Map(); // name -> characters
  for (const c of entities?.characters || []) {
    for (const name of new Set([c.name, ...(c.alternatives || []), ...(c.aliases || [])].map((n) => normalizeText(n, true)))) {
      if (name.length < 2) continue;
      if (!people.has(name)) people.set(name, []);
      people.get(name).push(c);
    }
  }

  /** "Erina Nakiri from Food Wars" -> that character, if the name and the show agree on exactly one. */
  function characterFrom(text) {
    const parts = String(text).match(/^\s*(.+?)\s*(?:\(|\s(?:from|in|of)\s)\s*(.+?)\s*\)?\s*$/i);
    if (!parts) return null;
    const show = onlyShow(parts[2]);
    if (show === null) return null;
    const name = normalizeText(parts[1], true);
    const isFrom = (c) => [...showsFor(normalizeText(c.primaryAnimeTitle, true))].includes(show);
    const found = (people.get(name) || []).filter(isFrom);
    const full = found.filter((c) => normalizeText(c.name, true) === name);
    const pick = full.length ? full : found;
    return pick.length === 1 ? pick[0] : null;
  }

  return {
    find: (text, prompt = '') => find(text, wordsOf(prompt)),
    onlyShow,
    characterFrom
  };
}
