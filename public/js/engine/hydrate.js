/**
 * Unpacks generated questions. Answers are only worked out when a question is first used,
 * so thousands of questions stay quick to load.
 */
import { calibratePool, normalizeAlias, stripParenthetical } from './calibrate.js';

const isOneWord = (t) => /^[a-z0-9!?.';:]+$/i.test(stripParenthetical(t));

function unpackPool(pool) {
  let n = 0;
  return pool.split('.').map((step) => (n += parseInt(step, 36)));
}

function toCandidate(q, [id, name, extra, aliases, pop, fun]) {
  const own = normalizeAlias(name);
  if (q.entityType === 'character') {
    const list = [own, ...aliases];
    if (q.shortNames) list.push(...own.split(' ').filter((p) => p.length >= 3));
    return { canonical: q.withShow && extra ? `${name} (${extra})` : name, aliases: list, pop, fun, entityId: id };
  }
  const titles = [name, extra].filter(Boolean);
  if (!q.titleRule) return { canonical: name, aliases: [own, ...titles.map(normalizeAlias), ...aliases], pop, fun, entityId: id };
  // "Starts with K" and "one-word title": only titles that follow the rule may be typed
  const letter = q.titleRule.startsWith('starts:') ? q.titleRule.slice(7) : null;
  const fits = (t) => (letter ? t.trim().toLowerCase().startsWith(letter) : isOneWord(t));
  const shown = titles.find(fits) || name;
  const ok = (al) => (letter ? al.startsWith(letter) : !al.includes(' '));
  return { canonical: shown, aliases: [normalizeAlias(shown), ...aliases.filter(ok)], pop, fun, entityId: id };
}

export function hydrateQuestions(table, packed) {
  return packed.map(({ pool, ...q }) => {
    let answers = null;
    Object.defineProperty(q, 'answers', {
      enumerable: true,
      configurable: true,
      get() {
        answers ||= calibratePool(unpackPool(pool).map((n) => toCandidate(q, table[n])), q.id, [], q.entityType);
        return answers;
      }
    });
    return q;
  });
}
