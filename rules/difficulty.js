/**
 * How hard a question is for somebody who mostly watches popular, recent anime.
 * easy / medium / hard goes by how many answers such a person is likely to know.
 */
import { FAMOUS_BELOW, obscurity } from '../public/js/engine/calibrate.js';
import { airedIn } from './dynamicQuestions.js';

const RECENT = 2012;
const KNOWN_SERIES = 200;
const ALWAYS_KNOWN = 40; // huge classics count whatever their age
const EASY = 8;
const MEDIUM = 4;

// About old shows, or about the people who make anime
const HARD_IDS = new Set([
  'scifi-90s-classics', 'scifi-anime-on-netflix-movies-or-ova', 'proc-action-2000s', 'proc-scifi-pre2010',
  'creators-japanese-seiyuu', 'creators-directors', 'creators-sawano'
]);
const isOld = (q) => /-(pre2000|2000s)$/.test(q.id) || (/^g-year-(\d+)$/.test(q.id) && Number(q.id.slice(7)) < 2014);
export const isVoice = (q) => q.topicGroup === 'seiyuu' || /^(g-voice|proc-seiyuu)-/.test(q.id);

export function createLevels(entities) {
  const rootOf = new Map(entities.anime.map((a) => [a.id, a.franchiseRootId ?? a.id]));
  const best = new Map();
  for (const a of entities.anime) {
    const r = rootOf.get(a.id);
    best.set(r, Math.max(best.get(r) || 0, a.popularity || 0));
  }
  const byId = new Map(entities.anime.map((a) => [a.id, a]));
  const ranked = [...best].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const recent = ranked.filter((id) => byId.has(id) && airedIn(byId.get(id), RECENT, 2099));
  const known = new Set([...ranked.slice(0, ALWAYS_KNOWN), ...recent.slice(0, KNOWN_SERIES)]);
  const charPop = (c) => 0.7 * Math.log1p(c.favourites || 0) + 0.3 * Math.log1p(c.animePopularity || 0);
  const chars = new Set(
    entities.characters
      .filter((c) => obscurity(charPop(c), 'character') < 0.45 && c.animeIds.some((id) => known.has(rootOf.get(id))))
      .map((c) => c.id)
  );

  return (q, ids) => {
    if (HARD_IDS.has(q.id) || isOld(q) || isVoice(q)) return 'hard';
    if (q.entityType !== 'anime' && q.entityType !== 'character') return 'medium';
    const linked = ids.filter(Boolean);
    if (linked.length < ids.length / 2) return 'medium'; // techniques and the like
    const n = linked.filter((id) => (q.entityType === 'anime' ? known.has(rootOf.get(id)) : chars.has(id))).length;
    if (/^franchise:\d+$/.test(q.topicGroup || '')) {
      // One show: you have either seen it or not, so only the very biggest are easy
      const at = ranked.indexOf(Number(q.topicGroup.slice(10)));
      return !known.has(ranked[at]) || n < MEDIUM ? 'hard' : at < 45 ? 'easy' : at < 90 ? 'medium' : 'hard';
    }
    return n >= EASY ? 'easy' : n >= MEDIUM ? 'medium' : 'hard';
  };
}

const MIN_FAMOUS = 4;
const YEAR = /\b(19|20)\d\d/;
const TWIST = /but NOT|who is NOT|episodes?\b|starting with|one-word|\bboth\b/;
// Hand-written questions about one show. Generated ones carry the show in their topicGroup.
const ONE_SHOW_IDS = new Set([
  'shonen-akatsuki', 'shonen-straw-hat', 'shonen-hashira', 'shonen-domain-expansions', 'shonen-bleach-captains', 'shonen-dragonball-forms',
  'shonen-jojo-parts', 'shonen-titan-shifters', 'shonen-phantom-troupe', 'shonen-fma-homunculi', 'shonen-onepiece-warlords', 'char-mha-class1a',
  'shonen-jinchuriki', 'shonen-stands-jojo', 'shonen-bleach-espada', 'shonen-fate-servants', 'shonen-dragonball-fusions', 'shonen-straw-hat-villains',
  'shonen-fma-state-alchemists', 'char-black-clover-captains', 'shonen-jujutsu-curses', 'shonen-hunter-ants', 'shonen-demon-slayer-upper-moons',
  'shonen-demon-slayer-breath', 'char-onepiece-devil-fruits', 'shonen-jjk-sorcerers', 'shonen-chainsaw-devils', 'shonen-haikyuu-teams',
  'char-sensei-kuroko-gom', 'slice-isekai-quartet'
]);

/**
 * How a question may be used in a new dive.
 * oneShow: about a single show, one per dive at most.
 * benched: asks about a year, has too few answers that nearly everybody knows, or is about a show fewer people have
 * seen. Never picked again.
 * twist: a second condition, a rule about the title or length, or a hard subject. One per dive at most.
 */
export function markMix(q, answers) {
  const generatedShow = /^franchise:/.test(q.topicGroup || '');
  const famous = answers.filter((a) => a.depth < FAMOUS_BELOW).length;
  if (generatedShow || ONE_SHOW_IDS.has(q.id)) q.oneShow = true;
  const aboutYears = YEAR.test(q.prompt) || /^(year|themeEra|genreEra)$/.test(q.family || '');
  if (aboutYears || famous < MIN_FAMOUS || (q.oneShow && q.level === 'hard')) q.benched = true;
  // Show titles can have commas of their own
  if (TWIST.test(q.prompt) || q.level === 'hard' || (!q.oneShow && /, /.test(q.prompt.replace(/\([^)]*\)/g, '')))) q.twist = true;
}
