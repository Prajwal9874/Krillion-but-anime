import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';

import { QUESTIONS, PACKS } from '../public/js/data/questions.js';
import { DIVE_BUDDIES, TIERS, getTierForDepth, getOverallRank } from '../public/js/data/buddies.js';
import { FAMOUS_BELOW } from '../public/js/engine/calibrate.js';
import { groupAnswers, pickExamples } from '../public/js/ui/answerList.js';
import {
  matchAnswer,
  getDailyQuestions,
  getQuestionsForSeed,
  encodeChallenge,
  decodeChallenge
} from '../public/js/engine/matcher.js';
import { DAILIES } from '../public/js/data/dailies.js';
import { clockLeft, findOpenDaily, forgetUnfinished, loadUnfinished, recordDiveCompletion, saveUnfinished } from '../public/js/engine/storage.js';
import { planDailies } from '../scripts/plan-dailies.mjs';
import { createServer } from '../server.js';
import { fileStore } from '../server/store.js';
import { createStatic } from '../server/static.js';
import { createReferee, parseVerdict, providersFromEnv } from '../referee.js';
import { createAuth, createLimiter } from '../server/auth.js';
import { CURATED_QUESTIONS } from '../rules/curatedQuestions.js';
import { DYNAMIC_RULES, dedupeByFranchise, generateProceduralQuestions } from '../rules/dynamicQuestions.js';
import { normalizeRawToEntities, postAniListQuery, fetchDeepCasts, castIsFinished, pickDeepTargets } from '../scripts/fetch-anilist.mjs';
import { validateTraitResponse, enrichTraits } from '../scripts/enrich-traits.mjs';
import { compileQuestions, calibratePool } from '../scripts/compile-questions.mjs';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

async function testAsync(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log('\nRunning Anillion verification suite...\n');

test('Question bank integrity & pack coverage', () => {
  assert.ok(QUESTIONS.length >= 40, `Expected >= 40 questions, got ${QUESTIONS.length}`);
  const ids = new Set();
  for (const q of QUESTIONS) {
    assert.ok(q.id && !ids.has(q.id), `Duplicate or missing question id: ${q.id}`);
    ids.add(q.id);
    assert.ok(PACKS[q.pack] && q.pack !== 'all', `Invalid pack "${q.pack}" on ${q.id}`);
    assert.ok(q.prompt && q.prompt.length > 10, `Short prompt on ${q.id}`);
    assert.ok(Array.isArray(q.answers) && q.answers.length >= 8, `Too few answers on ${q.id}`);
    for (const a of q.answers) {
      assert.ok(a.canonical, `Missing canonical on ${q.id}`);
      assert.ok(a.depth >= 100 && a.depth <= 1000 && a.depth % 10 === 0, `Invalid depth ${a.depth} on ${q.id}`);
      assert.ok(Number.isFinite(a.pct) && a.pct >= 0 && a.pct <= 100, `Invalid pct ${a.pct} on ${q.id}`);
    }
  }
  for (const packId of Object.keys(PACKS)) {
    if (packId === 'all') continue;
    const count = QUESTIONS.filter((q) => q.pack === packId).length;
    assert.ok(count >= 5, `Pack ${packId} should have >= 5 questions, got ${count}`);
  }
});

test('Matcher handles exact, Romaji, abbreviations, typos, and rejects misses', () => {
  const akatsukiQ = QUESTIONS.find((q) => q.id === 'shonen-akatsuki');
  const itachi = matchAnswer(akatsukiQ, 'Itachi');
  assert.equal(itachi.matched, true);
  assert.equal(itachi.answer.canonical, 'Itachi Uchiha');
  assert.equal(itachi.depth, 100, 'the obvious pick stays shallow');
  assert.match(itachi.why, /More famous than/);

  const juzo = matchAnswer(akatsukiQ, 'juzo biwa');
  assert.equal(juzo.matched, true);
  assert.ok(juzo.depth >= 600, 'the rarest pick goes deep');

  // Typo tolerance on longer names
  const oro = matchAnswer(akatsukiQ, 'Orochimru');
  assert.equal(oro.matched, true);
  assert.equal(oro.answer.canonical, 'Orochimaru');
  assert.equal(oro.matchType, 'fuzzy');

  // Romaji long vowel normalization (Giyuu -> Giyu)
  const hashiraQ = QUESTIONS.find((q) => q.id === 'shonen-hashira');
  const giyu = matchAnswer(hashiraQ, 'Giyuu Tomioka');
  assert.equal(giyu.matched, true);
  assert.equal(giyu.answer.canonical, 'Giyu Tomioka');

  // Romaji-aware fuzzy matching: vowel difference (ou/o) + 1 typo
  const class1aQ = QUESTIONS.find((q) => q.id === 'char-mha-class1a');
  const bakugoFuzzy = matchAnswer(class1aQ, 'katsuki bakugp');
  assert.equal(bakugoFuzzy.matched, true);
  assert.equal(bakugoFuzzy.matchType, 'fuzzy');
  assert.equal(bakugoFuzzy.answer.canonical, 'Katsuki Bakugo');
  const romajiPlusTypo = matchAnswer(
    {
      answers: [{ canonical: 'Katsuki Bakugou', aliases: ['katsuki bakugou', 'bakugou'], depth: 150, pct: 100 }]
    },
    'bakugp'
  );
  assert.equal(romajiPlusTypo.matched, true);
  assert.equal(romajiPlusTypo.matchType, 'fuzzy');

  // Short-word safety: "Rem" must NOT fuzzy-match "Ram"
  const siblingsQ = QUESTIONS.find((q) => q.id === 'char-siblings');
  const rem = matchAnswer(siblingsQ, 'rem');
  assert.equal(rem.answer.canonical, 'Rem (Re:Zero)');
  const ram = matchAnswer(siblingsQ, 'ram');
  assert.equal(ram.answer.canonical, 'Ram (Re:Zero)');

  // Fixed Ritsu alias separation
  const ritsu = matchAnswer(siblingsQ, 'ritsu');
  assert.equal(ritsu.answer.canonical, 'Ritsu Kageyama (Mob Psycho 100)');

  // Misses
  const miss = matchAnswer(akatsukiQ, 'Goku');
  assert.equal(miss.matched, false);
  assert.equal(miss.depth, 0);
  assert.equal(miss.tier.id, 'miss');
});

test('Matcher OSA autocorrection, formatting exactness, and strict anti-guessing guardrails', () => {
  const synthQ = {
    answers: [
      { canonical: 'Naruto', aliases: ['naruto'], depth: 100, pct: 20 },
      { canonical: 'Frieren', aliases: ['frieren'], depth: 150, pct: 15 },
      { canonical: 'Sasuke Uchiha', aliases: ['sasuke', 'sasuke uchiha'], depth: 180, pct: 12 },
      { canonical: 'Kaguya-sama: Love Is War', aliases: ['kaguya sama', 'kaguya-sama', 'love is war'], depth: 200, pct: 10 },
      { canonical: 'Jujutsu Kaisen', aliases: ['jujutsu kaisen', 'jjk'], depth: 220, pct: 8 },
      { canonical: 'Haikyuu!!', aliases: ['haikyuu', 'haikyu'], depth: 250, pct: 7 },
      { canonical: 'Attack on Titan', aliases: ['attack on titan', 'shingeki no kyojin', 'shingeki'], depth: 280, pct: 6 },
      { canonical: 'Demon Slayer', aliases: ['demon slayer', 'kimetsu no yaiba'], depth: 300, pct: 5 },
      { canonical: 'Death Note', aliases: ['death note'], depth: 320, pct: 4 },
      { canonical: 'One Piece', aliases: ['one piece'], depth: 340, pct: 4 },
      { canonical: 'Chainsaw Man', aliases: ['chainsaw man'], depth: 360, pct: 3 },
      { canonical: 'Bleach', aliases: ['bleach'], depth: 380, pct: 2 },
      { canonical: 'Satoru Gojo', aliases: ['gojo', 'satoru gojo'], depth: 400, pct: 1 },
      { canonical: 'Rem', aliases: ['rem'], depth: 420, pct: 1 },
      { canonical: 'Nami', aliases: ['nami'], depth: 440, pct: 1 },
      { canonical: 'Kira', aliases: ['kira'], depth: 460, pct: 0.5 },
      { canonical: 'Toshiro Hitsugaya', aliases: ['toshiro', 'toshiro hitsugaya'], depth: 480, pct: 0.25 },
      { canonical: 'Giyu Tomioka', aliases: ['giyu', 'giyu tomioka'], depth: 500, pct: 0.25 }
    ]
  };

  // 1. Must autocorrect (matchType: 'fuzzy', autoCorrected: true)
  const fuzzyCases = [
    ['nartuo', 'Naruto'],
    ['freiren', 'Frieren'],
    ['sauske', 'Sasuke Uchiha'],
    ['blech', 'Bleach'],
    ['kagya sama', 'Kaguya-sama: Love Is War'],
    ['jujtsu kaisen', 'Jujutsu Kaisen'],
    ['haikyyu', 'Haikyuu!!'],
    ['attackontitn', 'Attack on Titan']
  ];
  for (const [input, expectedCanon] of fuzzyCases) {
    const res = matchAnswer(synthQ, input);
    assert.equal(res.matched, true, `Expected "${input}" to autocorrect to "${expectedCanon}"`);
    assert.equal(res.matchType, 'fuzzy', `Expected "${input}" matchType=fuzzy`);
    assert.equal(res.autoCorrected, true, `Expected "${input}" autoCorrected=true`);
    assert.equal(res.answer.canonical, expectedCanon);
  }

  // Romaji + 1 typo combined
  const bakugoQ = {
    answers: [{ canonical: 'Katsuki Bakugou', aliases: ['katsuki bakugou', 'bakugou'], depth: 150, pct: 100 }]
  };
  const bakugo1 = matchAnswer(bakugoQ, 'bakugoo');
  assert.equal(bakugo1.matched, true);
  assert.equal(bakugo1.matchType, 'fuzzy');
  const bakugo2 = matchAnswer(bakugoQ, 'katsuki bakgou');
  assert.equal(bakugo2.matched, true);
  assert.equal(bakugo2.matchType, 'fuzzy');

  // 2. Must match exact (matchType: 'exact', autoCorrected: false)
  const exactCases = [
    ['deathnote', 'Death Note'],
    ['onepiece', 'One Piece'],
    ['chainsawman', 'Chainsaw Man'],
    ['toushiro', 'Toshiro Hitsugaya'],
    ['giyuu', 'Giyu Tomioka'],
    ['shingeki', 'Attack on Titan']
  ];
  for (const [input, expectedCanon] of exactCases) {
    const res = matchAnswer(synthQ, input);
    assert.equal(res.matched, true, `Expected "${input}" to match exact`);
    assert.equal(res.matchType, 'exact', `Expected "${input}" matchType=exact`);
    assert.equal(res.autoCorrected, false, `Expected "${input}" autoCorrected=false`);
    assert.equal(res.answer.canonical, expectedCanon);
  }

  // 3. Must REJECT (matched: false)
  // 4-letter near-misses/collisions
  for (const badShort of ['jogo', 'ram', 'yami', 'rika']) {
    const res = matchAnswer(synthQ, badShort);
    assert.equal(res.matched, false, `4-char collision "${badShort}" must NOT match`);
  }

  // Wild guesses / too far
  for (const wild of ['narutoooo', 'bleachington', 'satoru goku', 'asdfgh', 'dmn slyr']) {
    const res = matchAnswer(synthQ, wild);
    assert.equal(res.matched, false, `Wild guess "${wild}" must NOT match`);
  }

  // Partial multi-word guesses
  for (const partial of ['attack', 'demon']) {
    const res = matchAnswer(synthQ, partial);
    assert.equal(res.matched, false, `Partial multi-word "${partial}" must NOT match`);
  }

  // Ambiguous tie rejection (Kuroko vs Kuroki when typing Kuroka)
  const ambigQ = {
    answers: [
      { canonical: 'Kuroko', aliases: ['kuroko'], depth: 200, pct: 50 },
      { canonical: 'Kuroki', aliases: ['kuroki'], depth: 500, pct: 50 }
    ]
  };
  const ambigRes = matchAnswer(ambigQ, 'Kuroka');
  assert.equal(ambigRes.matched, false, 'Ambiguous tie "Kuroka" must be rejected as miss');
  assert.equal(ambigRes.matchType, 'miss');
  assert.equal(ambigRes.autoCorrected, false);
});

test('Daily dive deterministic seeding & Challenge link round-trip', () => {
  const d1 = getDailyQuestions('2026-12-01', 7);
  const d2 = getDailyQuestions('2026-12-01', 7);
  const d3 = getDailyQuestions('2026-12-02', 7);
  assert.equal(d1.length, 7);
  assert.deepEqual(d1.map((q) => q.id), d2.map((q) => q.id));
  assert.notDeepEqual(d1.map((q) => q.id), d3.map((q) => q.id));

  const packQ = getQuestionsForSeed('test-seed', 'shonen', 7);
  assert.equal(packQ.length, 7);
  assert.ok(packQ.every((q) => q.pack === 'shonen'));

  // Topic diversity: avoid repeating topicGroup when distinct topics exist
  const customPool = [
    { id: 't1', pack: 'characters', topicGroup: 'trait:hair', prompt: 'Hair 1', hint: '', answers: [] },
    { id: 't2', pack: 'characters', topicGroup: 'trait:hair', prompt: 'Hair 2', hint: '', answers: [] },
    { id: 't3', pack: 'characters', topicGroup: 'trait:hair', prompt: 'Hair 3', hint: '', answers: [] },
    { id: 't4', pack: 'characters', topicGroup: 'trait:visual', prompt: 'Visual 1', hint: '', answers: [] },
    { id: 't5', pack: 'characters', topicGroup: 'trait:archetype', prompt: 'Arch 1', hint: '', answers: [] },
    { id: 't6', pack: 'characters', topicGroup: 'studio:ghibli', prompt: 'Ghibli', hint: '', answers: [] }
  ];
  const diverse = getQuestionsForSeed('div-seed', 'characters', 4, customPool);
  assert.equal(diverse.length, 4);
  const topics = diverse.map((q) => q.topicGroup);
  assert.equal(new Set(topics).size, 4, `Expected 4 distinct topicGroups, got ${topics}`);

  const payload = {
    challenger: 'Prajwal',
    seed: 'seed-123',
    pack: 'all',
    count: 7,
    timerSeconds: 30,
    totalDepth: 4210,
    results: [{ canonical: 'Naruto', depth: 120 }]
  };
  const token = encodeChallenge(payload);
  const decoded = decodeChallenge(token);
  assert.deepEqual(decoded, payload);
});

test('Dailies: planned ahead, no repeats within 60 days, and safe from question bank changes', () => {
  const dateOf = (i) => new Date(Date.parse(DAILIES.start) + i * 86400000).toISOString().slice(0, 10);
  const ids = new Set(QUESTIONS.map((q) => q.id));
  DAILIES.days.forEach((day, i) => {
    assert.equal(new Set(day).size, 7, dateOf(i));
    assert.ok(day.every((id) => ids.has(id)), `${dateOf(i)} has a question that is gone; run npm run build:questions`);
    if (i < 15 || dateOf(i) < '2026-12-23') return; // the first days were picked before there was a plan
    const recent = new Set(DAILIES.days.slice(Math.max(0, i - 60), i).flat());
    assert.ok(!day.some((id) => recent.has(id)), `${dateOf(i)} repeats a recent question`);
  });
  assert.deepEqual(getDailyQuestions(dateOf(20)).map((q) => q.id), DAILIES.days[20]);
  assert.equal(getDailyQuestions('2040-01-01').length, 7, 'days after the plan still work');

  const today = dateOf(20);
  const same = planDailies(DAILIES, QUESTIONS, today);
  assert.deepEqual(same.days.slice(0, 35), DAILIES.days.slice(0, 35));
  // Take away one question from a past day and add a new one
  const gone = DAILIES.days[10][3];
  const bank = [...QUESTIONS.filter((q) => q.id !== gone), { ...QUESTIONS[0], id: 'brand-new' }];
  const next = planDailies(DAILIES, bank, today);
  const changed = next.days.slice(0, 35).flatMap((day, i) => day.filter((id, n) => id !== DAILIES.days[i][n]).map(() => i));
  assert.equal(changed.length, DAILIES.days.slice(0, 35).flat().filter((id) => id === gone).length, 'only the missing question is swapped');
  assert.ok(changed.includes(10) && !next.days.flat().includes(gone) && next.swapped === changed.length);
  assert.equal(next.days.length, 20 + 365 + 1);
});

test('An unfinished daily is remembered, its clock keeps running, and finishing clears it', () => {
  const mem = new Map();
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) } });
  try {
    const clock = { remMs: 20000, at: 1000, tries: [] };
    assert.deepEqual([clockLeft(clock, 1000), clockLeft(clock, 6000), clockLeft(clock, 99000), clockLeft(clock, 0), clockLeft(null)], [20000, 15000, 0, 20000, 0]);
    assert.equal(loadUnfinished('2026-12-22'), null);
    saveUnfinished('2026-12-22', { ids: ['a', 'b'], results: [{ depth: 300 }], clock });
    saveUnfinished('2026-12-20', { ids: ['c'], results: [], clock: null });
    assert.equal(loadUnfinished('2026-12-22').results[0].depth, 300);
    assert.deepEqual([findOpenDaily(6000), findOpenDaily(99000)], ['2026-12-22', null]);
    recordDiveCompletion({ mode: 'daily', dateStr: '2026-12-22', results: [{ depth: 300 }], totalDepth: 300 });
    assert.equal(loadUnfinished('2026-12-22'), null);
    forgetUnfinished('2026-12-20');
    assert.equal(loadUnfinished('2026-12-20'), null);
    mem.set('anikrillion_unfinished_v1', '[broken');
    assert.equal(findOpenDaily(), null);
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete globalThis.localStorage;
  }
});

test('Challenge links: anything a stranger could slip in is cleaned or refused', () => {
  const bad = '<img src=x onerror=alert(1)>';
  const c = decodeChallenge(encodeChallenge({
    challenger: { a: bad }, seed: 's', pack: '__proto__', count: 1e9, timerSeconds: bad, totalDepth: bad,
    q: [bad, 5, {}], results: [{ canonical: 7, depth: bad }, null], extra: bad
  }));
  assert.deepEqual(c, {
    challenger: 'Diver', seed: 's', q: [bad], pack: 'all', count: 10, timerSeconds: 30, totalDepth: 0,
    results: [{ canonical: '—', depth: 0 }, { canonical: '—', depth: 0 }]
  });
  for (const junk of [null, 5, {}, { seed: 's' }, { seed: { a: 1 }, results: [] }]) assert.equal(decodeChallenge(encodeChallenge(junk)), null);
});

test('A season number scores the same as the show, and series count in every year they aired', () => {
  const q = QUESTIONS.find((x) => x.id === 'g-year-2016');
  const plain = matchAnswer(q, 'haikyuu');
  for (const t of ['haikyuu season 3', 'Haikyuu S3', 'haikyuu 3rd season']) assert.equal(matchAnswer(q, t).answer, plain.answer, t);
  assert.ok(matchAnswer(q, 'one piece').matched, 'a long run counts in every year');
  assert.ok(!matchAnswer(q, 'frieren season 1').matched);
});

test('Scoring: fame counts everywhere, ties score the same, and short lists do not make famous answers rare', () => {
  const list = (pops, type = 'character') =>
    calibratePool(pops.map((pop, i) => ({ canonical: `Answer ${i}`, aliases: [`answer ${i}`], pop, entityId: i + 1 })), 'q', [], type);
  const stars = list([11.5, 11.4, 11.3, 11.2, 11.1]);
  assert.ok(stars.every((a) => a.depth < 300), 'a list of superstars has no rare answers');
  assert.equal(stars[0].depth, 100);
  const pad = Array.from({ length: 10 }, (_, i) => 11.5 - i / 10);
  const niche = list([...pad, 6, 6, 6, 4.9, 4.8]);
  assert.equal(new Set(niche.slice(10, 13).map((a) => a.depth)).size, 1, 'equal fame, equal score');
  assert.ok(niche[10].depth >= 500, 'obscure answers are rare');

  const long = list(Array.from({ length: 60 }, (_, i) => 11.5 - i / 8));
  const depths = long.map((a) => a.depth);
  assert.deepEqual(depths, [...depths].sort((a, b) => a - b), 'rarer never scores less');
  assert.deepEqual(depths.map((d) => d === 1000), long.map((_, i) => i >= 54), 'exactly the rarest tenth is worth 1000');
  assert.ok(depths.slice(1, 54).every((d, i) => d - depths[i] <= 80), 'no big jumps between neighbours');
  const tied = list([...Array.from({ length: 36 }, (_, i) => 11.5 - i / 8), 4, 4, 4, 4, 4, 4]);
  assert.ok(tied.slice(-6).every((a) => a.depth === 1000), 'equally rare answers are all worth 1000');
  for (const q of QUESTIONS) {
    const auto = q.answers.filter((a) => a.entityId && !a.set);
    auto.forEach((a, i) => assert.ok(!i || a.depth >= auto[i - 1].depth, `${q.id}: ${a.canonical} is rarer but scores less`));
  }
  const lore = (n) => calibratePool(Array.from({ length: n }, (_, i) => ({ canonical: `L ${i}`, aliases: [`l ${i}`], pop: 12 - i / 4 })), 'q');
  assert.ok(lore(9).every((a) => a.depth <= 300), 'a list of nine has no rare answers');
  assert.ok(lore(22).every((a) => a.depth <= 600), 'a guessed order is never a deep cut');
  const titan = matchAnswer(QUESTIONS.find((q) => q.id === 'shonen-titan-shifters'), 'cart titan');
  assert.equal(titan.depth, 600, 'Cart Titan is set to 600 by hand');
  assert.equal(matchAnswer(QUESTIONS.find((q) => q.id === 'char-antiheroes'), 'thorfinn').depth, 1000, 'Thorfinn is set to 1000 by hand');
  assert.equal(matchAnswer(QUESTIONS.find((q) => q.id === 'slice-fantasy-guilds'), 'nerv').depth, 850, 'NERV is set to 850 by hand');
});

test('Tiers, ranks, and buddies definitions', () => {
  assert.equal(getTierForDepth(0).id, 'miss');
  assert.deepEqual([100, 190, 200, 290, 300, 490, 500, 740, 750, 950, 1000].map((d) => getTierForDepth(d).id),
    ['plankton', 'plankton', 'known', 'known', 'schooler', 'schooler', 'rare', 'rare', 'deep-cut', 'deep-cut', 'krillion']);
  for (const t of TIERS.slice(1)) {
    const [from, to = from] = t.range.replace(/[m,]/g, '').split('–').map(Number);
    assert.deepEqual([getTierForDepth(from).id, getTierForDepth(to).id], [t.id, t.id], `the help screen shows the right range for ${t.name}`);
  }
  assert.equal(getOverallRank(6200, 7).title, 'Hashira Legend');
  assert.ok(DIVE_BUDDIES.length >= 8);
});

test('AniList normalization deduplicates sequels & filters obscure background characters', () => {
  const rawMedia = [
    {
      id: 1,
      title: { romaji: 'Boku no Hero Academia', english: 'My Hero Academia', native: '僕のヒーローアカデミア' },
      synonyms: ['MHA'],
      format: 'TV',
      episodes: 13,
      seasonYear: 2016,
      source: 'MANGA',
      popularity: 600000,
      favourites: 25000,
      genres: ['Action', 'Comedy'],
      tags: [{ name: 'Super Power', rank: 90, isMediaSpoiler: false }],
      studios: { nodes: [{ id: 4, name: 'bones' }] },
      relations: { edges: [] },
      characters: {
        edges: [
          {
            role: 'MAIN',
            node: { id: 101, name: { full: 'Izuku Midoriya', alternative: ['Deku'] }, gender: 'Male', favourites: 18000, description: 'Green hair hero.' },
            voiceActors: [{ id: 900, name: { full: 'Daiki Yamashita' }, favourites: 3000 }]
          },
          {
            role: 'SUPPORTING',
            node: { id: 102, name: { full: 'Random Student', alternative: [] }, gender: 'Male', favourites: 3, description: '' },
            voiceActors: []
          },
          {
            role: 'SUPPORTING',
            node: { id: 103, name: { full: 'All Might', alternative: ['Toshinori Yagi'] }, gender: 'Male', favourites: 9500, description: 'Mentor and symbol of peace.' },
            voiceActors: []
          }
        ]
      }
    },
    {
      id: 2,
      title: { romaji: 'Boku no Hero Academia 2', english: 'My Hero Academia Season 2', native: null },
      synonyms: [],
      format: 'TV',
      episodes: 25,
      seasonYear: 2017,
      source: 'MANGA',
      popularity: 550000,
      favourites: 20000,
      genres: ['Action'],
      tags: [],
      studios: { nodes: [{ id: 4, name: 'bones' }] },
      relations: { edges: [{ relationType: 'PREQUEL', node: { id: 1, type: 'ANIME', format: 'TV', popularity: 600000 } }] },
      characters: { edges: [] }
    }
  ];

  const entities = normalizeRawToEntities(rawMedia);
  assert.equal(entities.anime.length, 2);
  const s1 = entities.anime.find((a) => a.id === 1);
  const s2 = entities.anime.find((a) => a.id === 2);
  assert.equal(s1.isSequel, false);
  assert.equal(s2.isSequel, true);
  assert.equal(s2.franchiseRootId, 1);
  assert.ok(s1.aliases.includes('my hero academia'));
  assert.ok(s1.aliases.includes('mha'));

  // Random Student with favourites=3 and SUPPORTING must be filtered out
  assert.equal(entities.characters.some((c) => c.id === 102), false);
  assert.equal(entities.characters.some((c) => c.id === 101), true);
  assert.equal(entities.characters.some((c) => c.id === 103), true);
  const deku = entities.characters.find((c) => c.id === 101);
  assert.ok(deku.aliases.includes('deku'));
  assert.ok(deku.aliases.includes('midoriya izuku'));
});

await testAsync('AniList GraphQL client retries on HTTP 429', async () => {
  let calls = 0;
  const mockServer = http.createServer((req, res) => {
    calls += 1;
    if (calls === 1) {
      res.writeHead(429, { 'Retry-After': '0', 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Too Many Requests' }));
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'X-RateLimit-Remaining': '29',
      'X-RateLimit-Reset': String(Math.floor(Date.now() / 1000) + 60)
    });
    res.end(JSON.stringify({ data: { Page: { pageInfo: { hasNextPage: false }, media: [] } } }));
  });
  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const { port } = mockServer.address();
  try {
    const out = await postAniListQuery({
      endpoint: `http://127.0.0.1:${port}`,
      variables: { page: 1, perPage: 50 },
      baseBackoffMs: 50
    });
    assert.equal(calls, 2);
    assert.equal(out.rateInfo.remaining, 29);
  } finally {
    mockServer.closeAllConnections?.();
    await new Promise((r) => mockServer.close(r));
  }
});

test('Trait validation enforces strict closed JSON schema & confidence threshold', () => {
  const valid = validateTraitResponse({
    hairColor: 'white',
    visual: ['special_eyes'],
    archetype: ['mentor', 'overpowered'],
    confidence: 0.94
  });
  assert.equal(valid.hairColor, 'white');
  assert.deepEqual(valid.visual, ['special_eyes']);
  assert.equal(valid.filteredLowConfidence, false);

  // Low confidence drops tags cleanly
  const lowConf = validateTraitResponse({
    hairColor: 'pink',
    visual: ['glasses'],
    archetype: ['villain'],
    confidence: 0.4
  });
  assert.equal(lowConf.hairColor, null);
  assert.deepEqual(lowConf.visual, []);
  assert.equal(lowConf.filteredLowConfidence, true);

  // Invalid tags outside allowlist throw
  assert.throws(() =>
    validateTraitResponse({
      hairColor: 'rainbow',
      visual: [],
      archetype: [],
      confidence: 0.95
    })
  );
  assert.throws(() =>
    validateTraitResponse({
      hairColor: 'black',
      visual: ['laser_beam'],
      archetype: [],
      confidence: 0.95
    })
  );

  // Per-category confidence preserves confident hairColor even when archetype is uncertain
  const partialConf = validateTraitResponse({
    hairColor: 'white',
    visual: ['glasses'],
    archetype: ['mentor'],
    confidence: { hairColor: 0.92, visual: 0.85, archetype: 0.45 }
  });
  assert.equal(partialConf.hairColor, 'white');
  assert.deepEqual(partialConf.visual, ['glasses']);
  assert.deepEqual(partialConf.archetype, []);
  assert.equal(partialConf.filteredLowConfidence, false);
});

await testAsync('Offline LLM trait enricher retries invalid schema, retries errored entries, & writes checkpoints', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anikrillion-traits-'));
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(
    path.join(tmpDir, 'data', 'entities.json'),
    JSON.stringify({
      anime: [],
      characters: [
        { id: 1, name: 'Satoru Gojo', primaryAnimeTitle: 'Jujutsu Kaisen', gender: 'Male', favourites: 50000, animePopularity: 700000, description: 'White hair, Six Eyes' },
        { id: 2, name: 'Kento Nanami', primaryAnimeTitle: 'Jujutsu Kaisen', gender: 'Male', favourites: 12000, animePopularity: 700000, description: 'Blonde hair, wears glasses' }
      ],
      studios: [],
      staff: []
    })
  );

  // Pre-seed character #2 with a prior error to verify errored entries are retried
  fs.writeFileSync(
    path.join(tmpDir, 'data', 'traits.json'),
    JSON.stringify({
      updatedAt: '2026-01-01T00:00:00.000Z',
      characters: {
        '2': { id: 2, name: 'Kento Nanami', hairColor: null, visual: [], archetype: [], confidence: 0, error: 'HTTP 503' }
      }
    })
  );

  let reqCount = 0;
  const mockLlm = http.createServer((req, res) => {
    reqCount += 1;
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      // First attempt returns an invalid hairColor to verify retry behavior
      const payload =
        reqCount === 1
          ? { hairColor: 'silver_sparkle', visual: [], archetype: [], confidence: { hairColor: 0.9, visual: 0.9, archetype: 0.9 } }
          : body.includes('Satoru Gojo')
            ? { hairColor: 'white', visual: ['special_eyes'], archetype: ['mentor', 'overpowered'], confidence: { hairColor: 0.96, visual: 0.95, archetype: 0.9 } }
            : { hairColor: 'blonde', visual: ['glasses'], archetype: ['mentor'], confidence: { hairColor: 0.92, visual: 0.9, archetype: 0.88 } };

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: { content: JSON.stringify(payload) } }));
    });
  });

  await new Promise((r) => mockLlm.listen(0, '127.0.0.1', r));
  const { port } = mockLlm.address();

  try {
    const store = await enrichTraits({
      rootDir: tmpDir,
      limit: 10,
      checkpointEvery: 1,
      llmConfig: { ollamaUrl: `http://127.0.0.1:${port}`, llmApiUrl: '' }
    });
    assert.equal(reqCount, 3); // 1 invalid + 2 valid (including retried #2!)
    assert.equal(store.characters['1'].hairColor, 'white');
    assert.deepEqual(store.characters['2'].visual, ['glasses']);
    assert.equal(store.characters['2'].error, undefined);

    // Re-running now that both succeeded should skip both (0 extra LLM calls)
    const beforeReRun = reqCount;
    await enrichTraits({
      rootDir: tmpDir,
      limit: 10,
      llmConfig: { ollamaUrl: `http://127.0.0.1:${port}`, llmApiUrl: '' }
    });
    assert.equal(reqCount, beforeReRun);
  } finally {
    mockLlm.closeAllConnections?.();
    await new Promise((r) => mockLlm.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Compiler rarity math, alias collision resolution, and procedural pool >= 25 threshold', () => {
  // Pool calibration sums pct to 100.0 and maps onto the tiers
  const warnings = [];
  const pool = calibratePool(
    [
      { canonical: 'Alpha', aliases: ['alpha', 'shared'], pop: 13.0 },
      { canonical: 'Beta', aliases: ['beta', 'shared'], pop: 10.0 },
      { canonical: 'Gamma', aliases: ['gamma'], pop: 7.0 }
    ],
    'test-q',
    warnings
  );
  assert.equal(pool.length, 3);
  assert.equal(pool[0].depth, 100);
  assert.equal(pool[2].depth, 300); // too short a list for anything rarer
  const pctSum = pool.reduce((a, b) => a + b.pct, 0);
  assert.ok(Math.abs(pctSum - 100) < 0.05, `pct sum was ${pctSum}`);
  // Collision warning emitted and "shared" kept only on Alpha
  assert.ok(warnings.some((w) => w.includes('shared')));
  assert.ok(pool[0].aliases.includes('shared'));
  assert.ok(!pool[1].aliases.includes('shared'));

  // Build synthetic entities with 30 Romance anime pre-2015 to trigger procedural rule
  const synthAnime = Array.from({ length: 30 }, (_, i) => ({
    id: 500 + i,
    titleRomaji: `Romance Show ${i}`,
    titleEnglish: `Romance Show ${i}`,
    canonical: `Romance Show ${i}`,
    aliases: [`romance show ${i}`],
    format: 'TV',
    episodes: 12,
    seasonYear: 2010 + (i % 4),
    source: 'MANGA',
    popularity: 200000 - i * 4000,
    favourites: 5000,
    genres: ['Romance'],
    tags: [{ name: 'School', rank: 80 }],
    studioIds: [1],
    studioNames: ['Kyoto Animation'],
    isSequel: false,
    franchiseRootId: 500 + i
  }));

  const synthEntities = {
    anime: synthAnime,
    characters: [],
    studios: [{ id: 1, name: 'Kyoto Animation', aliases: ['kyoto animation'], animeIds: synthAnime.map((a) => a.id), topPopularity: 200000 }],
    staff: []
  };

  const { questions } = compileQuestions({
    entities: synthEntities,
    curatedQuestions: CURATED_QUESTIONS,
    dynamicRules: DYNAMIC_RULES.filter((r) => r.id === 'slice-romcom' || r.id === 'creators-kyoani'),
    strict: false,
    minDynamicAnswers: 15,
    minProceduralAnswers: 25
  });

  assert.ok(questions.some((q) => q.id === 'slice-romcom'));
  assert.ok(questions.some((q) => q.id === 'proc-romance-pre2015'));
  // Ensure under-populated procedural rules (e.g. Action 2000s = 0) are NOT emitted
  assert.equal(questions.some((q) => q.id === 'proc-action-2000s'), false);

  // Strict mode throws if a dynamic rule has < 15 answers
  assert.throws(() =>
    compileQuestions({
      entities: { anime: synthAnime.slice(0, 5), characters: [], studios: [], staff: [] },
      curatedQuestions: [],
      dynamicRules: DYNAMIC_RULES.filter((r) => r.id === 'slice-romcom'),
      strict: true,
      minDynamicAnswers: 15
    })
  );

  // Large pool (> 500 candidates) calibrates to exact 100.00% without crashing or crushing #1
  const largePool = calibratePool(
    Array.from({ length: 520 }, (_, i) => ({
      canonical: `Comedy Show ${i}`,
      aliases: [`comedy show ${i}`],
      pop: 13.5 - i * 0.015
    })),
    'large-pool-test'
  );
  assert.equal(largePool.length, 520);
  const largeSum = Math.round(largePool.reduce((a, b) => a + b.pct, 0) * 100) / 100;
  assert.equal(largeSum, 100);
  assert.ok(largePool[0].pct > largePool[1].pct, 'Expected #1 answer to have strictly highest pct');
  assert.ok(largePool[0].pct > 1.0, `Expected realistic top pct, got ${largePool[0].pct}`);

  // Studio-switch sequel deduplication: sequel with new studio still appears under new studio
  const studioSwitchAnime = [
    {
      id: 10,
      canonical: 'Attack on Titan',
      aliases: ['attack on titan', 'aot'],
      format: 'TV',
      popularity: 800000,
      studioNames: ['Wit Studio'],
      isSequel: false,
      franchiseRootId: 10
    },
    {
      id: 11,
      canonical: 'Attack on Titan Final Season',
      aliases: ['attack on titan final season'],
      format: 'TV',
      popularity: 650000,
      studioNames: ['MAPPA'],
      isSequel: true,
      franchiseRootId: 10
    }
  ];
  const mappaDeduped = dedupeByFranchise(
    studioSwitchAnime.filter((a) => a.studioNames.includes('MAPPA')),
    studioSwitchAnime
  );
  assert.equal(mappaDeduped.length, 1);
  assert.ok(mappaDeduped[0].aliases.includes('attack on titan'));
  assert.ok(mappaDeduped[0].aliases.includes('aot'));

  // Dynamic rule takes precedence over curated rule sharing same ID
  const { questions: precedenceOut } = compileQuestions({
    entities: {
      anime: synthAnime,
      characters: [],
      studios: [],
      staff: []
    },
    curatedQuestions: [
      {
        id: 'slice-romcom',
        pack: 'slice',
        entityType: 'lore',
        prompt: 'Curated shadow',
        hint: '',
        answers: [{ canonical: 'FallbackOnly', aliases: ['fallbackonly'], manualRank: 1 }]
      }
    ],
    dynamicRules: DYNAMIC_RULES.filter((r) => r.id === 'slice-romcom'),
    minDynamicAnswers: 15
  });
  const romcomCompiled = precedenceOut.find((q) => q.id === 'slice-romcom');
  assert.equal(romcomCompiled.answers.length, 30);
  assert.equal(romcomCompiled.topicGroup, 'genre:romance');

  // Compiled curated questions remain 100% compatible with frontend matchAnswer
  const akatsukiCompiled = questions.find((q) => q.id === 'shonen-akatsuki');
  const m = matchAnswer(akatsukiCompiled, 'itachi');
  assert.equal(m.matched, true);
  assert.equal(m.answer.canonical, 'Itachi Uchiha');
});

await testAsync('Live multiplayer HTTP + SSE server end-to-end flow', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Health & static index.html
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);

    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('ANILLION'));

    // 2. Host creates a room
    const createRes = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nickname: 'GojoFan',
        buddyId: 'chibi-krill',
        pack: 'shonen',
        questionCount: 5,
        timerSeconds: 30
      })
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.ok(created.code && created.playerId);

    // 3. Friend joins room
    const joinRes = await fetch(`${baseUrl}/api/rooms/${created.code}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nickname: 'ZoroLost',
        buddyId: 'shinobi-squid'
      })
    });
    assert.equal(joinRes.status, 200);
    const joined = await joinRes.json();
    assert.equal(joined.room.players.length, 2);

    // 4. Open SSE streams for both players to observe round state & reveal
    const events = [];
    const sseReq = http.get(`${baseUrl}/api/rooms/${created.code}/stream?playerId=${created.playerId}`, (res) => {
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        for (const line of chunk.split('\n')) {
          if (line.startsWith('data: ')) {
            events.push(JSON.parse(line.slice(6)));
          }
        }
      });
    });
    const sseReq2 = http.get(`${baseUrl}/api/rooms/${created.code}/stream?playerId=${joined.playerId}`, () => {});

    await new Promise((r) => setTimeout(r, 120));

    // 5. Host starts dive
    const startRes = await fetch(`${baseUrl}/api/rooms/${created.code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: created.playerId })
    });
    assert.equal(startRes.status, 200);
    await new Promise((r) => setTimeout(r, 100));

    const qEvent = events.findLast((e) => e.phase === 'question');
    assert.ok(qEvent && qEvent.currentQuestion, 'Expected question phase via SSE');

    // 6. Both players submit answers -> auto-resolves to reveal!
    const ans1 = await fetch(`${baseUrl}/api/rooms/${created.code}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: created.playerId, answer: 'definitely wrong answer xyz' })
    });
    assert.equal(ans1.status, 200);
    assert.equal((await ans1.json()).retry, true, 'a wrong answer lets you try again');
    const ans1b = await fetch(`${baseUrl}/api/rooms/${created.code}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: created.playerId, answer: 'still very wrong xyz' })
    });
    assert.equal((await ans1b.json()).retry, true, 'tries are unlimited');
    const post = (answer, playerId = created.playerId) =>
      fetch(`${baseUrl}/api/rooms/${created.code}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId, answer })
      }).then((r) => r.json());
    for (let i = 0; i < 10; i++) assert.equal((await post(`wrong guess number ${i} xyz`)).retry, true);
    assert.equal((await post('still very wrong xyz')).repeat, true, 'repeats are spotted');
    assert.equal((await post('')).submission.matched, false, 'an empty answer skips the round');

    const ans2 = await fetch(`${baseUrl}/api/rooms/${created.code}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: joined.playerId, answer: qEvent.currentQuestion ? QUESTIONS.find((q) => q.id === qEvent.currentQuestion.id).answers[0].canonical : '' })
    });
    assert.equal(ans2.status, 200);

    await new Promise((r) => setTimeout(r, 120));
    const revealEvent = events.findLast((e) => e.phase === 'reveal');
    assert.ok(revealEvent && revealEvent.reveal, 'Expected auto-reveal after all players submitted');
    assert.equal(revealEvent.reveal.submissions.length, 2);
    const sentQ = QUESTIONS.find((q) => q.id === revealEvent.reveal.question.id);
    const sent = JSON.stringify(revealEvent);
    for (const key of ['surfaceTraps', 'abyssalGems', 'allAnswers', 'totalValidAnswers']) assert.ok(!sent.includes(key), `${key} must not be sent`);
    for (const a of sentQ.answers.slice(1)) {
      if (a.canonical.length > 12 && !sentQ.answers[0].canonical.includes(a.canonical) && !sentQ.prompt.includes(a.canonical) && !(sentQ.hint || '').includes(a.canonical)) {
        assert.ok(!sent.includes(JSON.stringify(a.canonical)), 'reveal must not give away other answers');
      }
    }

    sseReq.destroy();
    sseReq2.destroy();
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

await testAsync('Rooms: a refresh keeps your seat, and a host who leaves is replaced', async () => {
  const server = createServer({ hostGraceMs: 150 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/rooms`;
  const post = async (url, body) => {
    const res = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const host = await post('', { nickname: 'Host' });
    const url = `/${host.code}`;
    const guest = await post(`${url}/join`, { nickname: 'Guest' });
    let room;
    const open = (id, onState = () => {}) =>
      new Promise((resolve) => {
        const req = http.get(`${base}${url}/stream?playerId=${id}`, (res) => {
          res.setEncoding('utf8');
          res.on('error', () => {});
          res.on('data', (chunk) => {
            for (const line of chunk.split('\n')) if (line.startsWith('data: ')) onState(JSON.parse(line.slice(6)));
            resolve(req);
          });
        });
        req.on('error', () => {});
      });
    let hostTab = await open(host.playerId);
    await open(guest.playerId, (s) => (room = s));
    await post(`${url}/start`, { playerId: host.playerId });
    for (const id of [host.playerId, guest.playerId]) await post(`${url}/answer`, { playerId: id, answer: '' });

    // A quick refresh: same seat, still host
    hostTab.destroy();
    await wait(40);
    const again = await post(`${url}/join`, { playerId: host.playerId, resume: true });
    assert.deepEqual([again.status, again.playerId, again.room.phase, again.room.players.length], [200, host.playerId, 'reveal', 2]);
    hostTab = await open(host.playerId);
    await wait(250);
    assert.equal(room.hostId, host.playerId, 'a refresh does not cost you the room');

    // Gone for good: the guest takes over and the game goes on
    hostTab.destroy();
    await wait(300);
    assert.equal(room.hostId, guest.playerId);
    assert.equal((await post(`${url}/next`, { playerId: guest.playerId })).status, 200);

    // The old host opens the invite again: old seat, no longer host
    const back = await post(`${url}/join`, { nickname: 'Host', playerId: host.playerId });
    assert.deepEqual([back.status, back.playerId, back.room.hostId], [200, host.playerId, guest.playerId]);
    // Someone who is here keeps their seat to themselves, and strangers still cannot enter mid-game
    assert.equal((await post(`${url}/join`, { nickname: 'x', playerId: guest.playerId })).status, 409);
    assert.equal((await post(`${url}/join`, { nickname: 'x' })).status, 409);
    assert.equal((await post(`${url}/join`, { playerId: 'nobody', resume: true })).status, 404);
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
});

// ---- Full casts
await testAsync('Full casts: picks cut-off shows, pages until obscure, skips repeats, and can resume', async () => {
  const edge = (id, role, favourites) => ({ role, node: { id, name: { full: `Person ${id}` }, favourites }, voiceActors: [] });
  const full = (start) => Array.from({ length: 25 }, (_, i) => edge(start + i, 'SUPPORTING', 100));
  const media = [
    { id: 1, popularity: 900, title: { english: 'Big' }, characters: { edges: full(100) } },
    { id: 2, popularity: 800, title: { english: 'Small' }, characters: { edges: [edge(1, 'MAIN', 5)] } }
  ];
  const rawDump = { media };
  const targets = pickDeepTargets(media, normalizeRawToEntities(media), 300);
  assert.deepEqual(targets.map((m) => m.id), [1]);
  const pages = { 2: [edge(100, 'SUPPORTING', 100), edge(200, 'SUPPORTING', 40)], 3: [edge(201, 'SUPPORTING', 7), edge(202, 'SUPPORTING', 2)] };
  const asked = [];
  let saves = 0;
  const post = async ({ variables: v }) => {
    asked.push(v.charPage);
    return { data: { Page: { media: [{ id: 1, characters: { pageInfo: { hasNextPage: true }, edges: pages[v.charPage] } }] } }, rateInfo: {} };
  };
  const added = await fetchDeepCasts({ rawDump, targets, save: () => (saves += 1), rpm: 600000, post });
  assert.deepEqual([added, asked, saves, media[0].castDone], [3, [2, 3], 2, true]);
  assert.equal(pickDeepTargets(media, normalizeRawToEntities(media)).length, 0, 'finished shows are not asked again');
  const names = normalizeRawToEntities(media).characters.map((c) => c.id);
  assert.ok(names.includes(201) && !names.includes(202), '5+ favorites stay, fewer do not');
  assert.equal(castIsFinished([edge(1, 'BACKGROUND', 900)], true), true);
});

test('Popular characters keep their short name even when many share it', () => {
  const cast = [['Erza Scarlet', 9000], ['Erza Knight', 50], ['Erza Minor', 20], ['Erza Other', 16]];
  const { characters } = normalizeRawToEntities([
    { id: 1, popularity: 1, title: { english: 'Show' }, characters: { edges: cast.map(([full, favourites], i) => ({ role: 'SUPPORTING', node: { id: i + 1, name: { full }, favourites } })) } }
  ]);
  assert.deepEqual(characters.filter((c) => c.aliases.includes('erza')).map((c) => c.name), ['Erza Scarlet', 'Erza Knight']);
});

// ---- Generated questions and no repeats
test('Generated questions are many, unique, fair-sized, and follow their own rules', () => {
  const gen = QUESTIONS.filter((q) => q.id.startsWith('g-'));
  assert.ok(gen.length >= 800, `expected 800+, got ${gen.length}`);
  assert.equal(new Set(gen.map((q) => q.prompt)).size, gen.length, 'no prompt appears twice');
  for (const q of gen) {
    assert.ok(q.answers.length >= 12 && q.answers.length <= (q.entityType === 'character' ? 900 : 350), `${q.id} has ${q.answers.length} answers`);
    assert.ok(!/\b(undefined|null|NaN)\b|^Name a [aeiouAEIOU]/.test(q.prompt), `odd wording: ${q.prompt}`);
    if (q.titleRule?.startsWith('starts:')) {
      for (const a of q.answers) assert.ok(a.canonical.toLowerCase().startsWith(q.titleRule.slice(7)), `${q.id}: ${a.canonical}`);
    }
  }
});

test('Big shows keep their cast question, with plenty of characters', () => {
  for (const [show, least] of [['ONE PIECE', 400], ['Naruto', 200], ['Bleach', 150], ['Attack on Titan', 90]]) {
    const q = QUESTIONS.find((x) => x.prompt.toLowerCase() === `name a character from ${show.toLowerCase()}`);
    assert.ok(q, `${show} has no cast question`);
    assert.ok(q.answers.length >= least, `${show} has only ${q.answers.length}`);
  }
});

test('Dives avoid seen questions, then bring back the oldest', () => {
  const seen = [];
  const distinct = new Set();
  for (let d = 0; d < 60; d++) {
    const dive = getQuestionsForSeed(`d${d}`, 'all', 7, QUESTIONS, seen);
    assert.equal(dive.length, 7);
    for (const q of dive) {
      assert.ok(!distinct.has(q.id), `repeat: ${q.id}`);
      distinct.add(q.id);
      seen.push(q.id);
    }
  }
  assert.deepEqual(
    getQuestionsForSeed('same', 'all', 7, QUESTIONS, seen).map((q) => q.id),
    getQuestionsForSeed('same', 'all', 7, QUESTIONS, seen).map((q) => q.id)
  );
  const small = QUESTIONS.filter((q) => !q.benched && !q.twist && !q.oneShow).slice(0, 10);
  const all = small.map((q) => q.id);
  const back = getQuestionsForSeed('x', 'all', 3, small.map((q) => ({ ...q, topicGroup: undefined })), all);
  assert.deepEqual(back.map((q) => q.id), all.slice(0, 3), 'when everything is seen, oldest first');
});

test('Every new dive keeps to the mix: no years, one twist, one show, famous answers, mostly easy', () => {
  const check = (dive, where) => {
    assert.equal(dive.length, 7, where);
    for (const q of dive) {
      assert.ok(!/\b(19|20)\d\d/.test(q.prompt), `${where} asks about a year: ${q.prompt}`);
      assert.ok(q.answers.filter((a) => a.depth < FAMOUS_BELOW).length >= 4, `${where} has too few famous answers: ${q.prompt}`);
    }
    assert.ok(dive.filter((q) => /but NOT|NOT a main|starting with|one-word|both|episodes|voiced by|, based on|, with a/.test(q.prompt)).length <= 1, `${where} has two twists`);
    assert.ok(dive.filter((q) => q.oneShow).length <= 1, `${where} has two single-show questions`);
  };
  const byId = new Map(QUESTIONS.map((q) => [q.id, q]));
  DAILIES.days.slice(15).forEach((day, i) => check(day.map((id) => byId.get(id)), `daily ${i + 15}`));
  for (const pack of Object.keys(PACKS)) {
    const seen = [];
    for (let d = 0; d < 40; d++) {
      const dive = getQuestionsForSeed(`m${d}`, pack, 7, QUESTIONS, seen);
      check(dive, `${pack} dive ${d}`);
      seen.push(...dive.map((q) => q.id));
    }
  }
  let easy = 0, voice = 0;
  for (let d = 0; d < 300; d++) {
    const dive = getQuestionsForSeed(`e${d}`, 'all', 7);
    easy += dive.filter((q) => q.level === 'easy').length;
    voice += dive.filter((q) => q.family === 'voice').length;
  }
  assert.ok(easy / 2100 > 0.6, `only ${easy} easy`);
  assert.ok(voice <= 30, `${voice} voice`);
  for (const text of ['anime that aired in the 2000s', 'with a season of 13 episodes']) assert.ok(QUESTIONS.some((q) => q.prompt.includes(text)), 'old questions stay in the bank for old links');
});

test('Every kind of question turns up, and none takes over', () => {
  const count = {};
  for (let d = 0; d < 200; d++) for (const q of getQuestionsForSeed(`f${d}`, 'all', 7)) count[q.family || 'hand'] = (count[q.family || 'hand'] || 0) + 1;
  for (const fam of ['hand', 'theme', 'cast', 'twist', 'genrePair', 'voice', 'letter', 'studio']) {
    assert.ok(count[fam] > (fam === 'voice' ? 0 : 10), `${fam} only came up ${count[fam] || 0} times`);
    assert.ok(count[fam] < 1400 * 0.4, `${fam} takes over with ${count[fam]}`);
  }
});

// ---- AI referee (fake AI, no network)
const refQ = {
  id: 'ref-q', prompt: 'Name a blue-haired anime character', hint: '', entityType: 'character',
  answers: [
    { canonical: 'Rem (Re:Zero)', aliases: ['rem'], depth: 50, pct: 70, pop: 9, entityId: 1 },
    { canonical: 'Botan (YYH)', aliases: ['botan'], depth: 1000, pct: 30, pop: 5, entityId: 2 }
  ]
};
const refEntities = {
  anime: [],
  characters: [
    { id: 1, name: 'Rem', aliases: ['rem'], favourites: 40000, animePopularity: 600000, primaryAnimeTitle: 'Re:ZERO' },
    { id: 77, name: 'Ichigo', aliases: ['ichigo'], favourites: 900, animePopularity: 100000, primaryAnimeTitle: 'FRANXX' }
  ]
};
const fakeAi = (reply, calls = []) => async (url, init) => {
  calls.push(JSON.parse(init.body).model);
  const r = typeof reply === 'function' ? reply(calls.length) : reply;
  if (r instanceof Error) throw r;
  return { ok: true, json: async () => ({ choices: [{ message: { content: r } }] }) };
};
const twoModels = [{ url: 'http://x', key: 'k', model: 'main' }, { url: 'http://x', key: 'k', model: 'backup' }];
const yes = JSON.stringify({ valid: true, canonical: 'Ichigo (FRANXX)', candidateId: 77, reason: 'Her hair is blue.' });

await testAsync('Referee accepts, scores by popularity, and remembers rulings on disk', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anikrillion-ref-'));
  const filePath = path.join(dir, 'v.json');
  const calls = [];
  const ref = createReferee({ entities: refEntities, providers: twoModels, filePath, fetchImpl: fakeAi(yes, calls) });
  const [v, again] = await Promise.all([ref.judge(refQ, 'Ichigo'), ref.judge(refQ, ' ichigo ')]);
  assert.equal(v.matched, true);
  assert.ok(v.depth > 50 && v.depth < 1000);
  assert.equal(again.depth, v.depth);
  assert.deepEqual(calls, ['main'], 'same answer is only asked once');
  const reopened = createReferee({ entities: refEntities, providers: twoModels, filePath, fetchImpl: fakeAi(new Error('must not be called')) });
  assert.equal(reopened.cached(refQ, 'ICHIGO').depth, v.depth);
});

await testAsync('Referee accepts a clear part of a title without the AI, and leaves unclear ones alone', async () => {
  const facts = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../server/anilist-facts.json.gz', import.meta.url))));
  const pool = (type, names) => names.map((canonical, i) => ({ canonical, aliases: [], depth: 300, pct: 1, pop: 10 - i }));
  const shows = {
    id: 'part-q', prompt: 'Name an anime people like', hint: '', entityType: 'anime',
    answers: pool('anime', ['Tokyo Revengers', 'Tune In to the Midnight Heart', 'Alya Sometimes Hides Her Feelings in Russian', "Kuroko's Basketball", 'My Hero Academia',
      'The 100 Girlfriends Who Really, Really, Really, Really, REALLY Love You', 'Demon Slayer: Kimetsu no Yaiba', 'Rascal Does Not Dream of Bunny Girl Senpai', 'Re:ZERO -Starting Life in Another World-'])
  };
  const chefs = { id: 'chef-q', prompt: 'Name an anime chef', hint: '', entityType: 'character', answers: pool('character', ['Erina Nakiri (Food Wars)', 'Sanji (One Piece)']) };
  const calls = [];
  const ref = createReferee({ entities: facts, providers: twoModels, fetchImpl: fakeAi('{"valid": false, "reason": "No."}', calls) });
  for (const [typed, want] of [
    ['revengers', 'Tokyo Revengers'], ['tune into midnight heart', 'Tune In to the Midnight Heart'], ['mayonaka no heart', 'Tune In to the Midnight Heart'],
    ['alya hides her feelings in russian', 'Alya Sometimes Hides Her Feelings in Russian'], ['kurokou', "Kuroko's Basketball"],
    ['100 girlfrioends who love you', 'The 100 Girlfriends Who Really, Really, Really, Really, REALLY Love You']
  ]) assert.equal((await ref.judge(shows, typed))?.canonical, want, typed);
  assert.equal((await ref.judge(chefs, 'Erina Nakiri from Food Wars')).canonical, 'Erina Nakiri (Food Wars)');
  assert.equal(calls.length, 0, 'none of these need the AI');

  // Shared words, describing words, other shows, and the right name from the wrong show
  for (const typed of ['academia', 'demon', 'basketball', 'dream', 'another', 'Homer Simpson']) assert.equal((await ref.judge(shows, typed)).matched, false, typed);
  assert.equal((await ref.judge(chefs, 'Erina Nakiri from Naruto')).matched, false);
  assert.equal(calls.length, 7, 'the AI decides those');
  const letter = { ...shows, id: 'letter-q', prompt: 'Name an anime starting with the letter T' };
  assert.equal((await ref.judge(letter, 'revengers')).matched, false, 'title puzzles need the title');

  // An old AI "no" gives way to the list, but a person's "no" stays
  const old = (model) => ({ 'part-q|revengers': { valid: false, canonical: 'x', reason: 'No.', model } });
  const store = (model) => ({ all: () => old(model), load: async () => old(model), get: async () => null, put: async () => {}, take: async () => true });
  assert.equal(createReferee({ entities: facts, store: store('main') }).cached(shows, 'revengers').matched, true);
  assert.equal(createReferee({ entities: facts, store: store('human') }).cached(shows, 'revengers').matched, false);
});

await testAsync('Referee uses the backup on errors only, never to shop for a yes', async () => {
  const calls = [];
  const ref = createReferee({ providers: twoModels, fetchImpl: fakeAi((n) => (n === 1 ? new Error('down') : yes), calls) });
  assert.equal((await ref.judge(refQ, 'ichigo')).matched, true);
  assert.deepEqual(calls, ['main', 'backup']);
  const noCalls = [];
  const no = createReferee({ providers: twoModels, fetchImpl: fakeAi('{"valid": false, "reason": "Orange hair."}', noCalls) });
  assert.equal((await no.judge(refQ, 'ichigo kurosaki')).matched, false);
  assert.deepEqual(noCalls, ['main']);
});

await testAsync('Referee caps unknown answers, ignores made-up ids, and obeys the daily limit', async () => {
  const ref = createReferee({ entities: refEntities, providers: twoModels, dailyLimit: 1, fetchImpl: fakeAi('{"valid":true,"canonical":"Nobody","candidateId":999,"reason":"ok"}') });
  const v = await ref.judge(refQ, 'nobody famous');
  assert.ok(v.matched && v.depth <= 600);
  assert.equal(await ref.judge(refQ, 'someone else'), null, 'over the limit means no ruling');
  assert.equal(await ref.judge(refQ, 'aaaa'), null);
});

await testAsync('Overrule flips a ruling, and failures are not remembered', async () => {
  const ref = createReferee({ entities: refEntities, providers: twoModels, fetchImpl: fakeAi(new Error('down')) });
  assert.equal(await ref.judge(refQ, 'ichigo'), null);
  assert.equal(ref.cached(refQ, 'ichigo'), null);
  assert.equal((await ref.overrule(refQ, 'ichigo', true, false)).matched, true);
  assert.equal(ref.cached(refQ, 'ichigo'), null, 'a one-round overrule is not saved');
  assert.equal((await ref.overrule(refQ, 'ichigo', true, true)).saved, true);
  assert.equal(ref.cached(refQ, 'ichigo').canonical, 'Ichigo (FRANXX)');
});

test('Referee reads messy replies and env settings', () => {
  assert.equal(parseVerdict('Sure! ```json\n{"valid":true,"canonical":"X"}\n```').valid, true);
  assert.throws(() => parseVerdict('yes'));
  assert.throws(() => parseVerdict('{"valid":"yes"}'));
  assert.equal(providersFromEnv({ LLM_API_URL: 'http://a', LLM_API_KEY: 'k', LLM_MODEL: 'm' }).length, 1);
  assert.equal(providersFromEnv({ BACKUP_API_URL: 'http://a', BACKUP_API_KEY: 'k', BACKUP_MODELS: 'exact-a' }).length, 2);
});

await testAsync('Referee keeps working when the database is down, and reads rulings made elsewhere', async () => {
  const down = async () => { throw new Error('db down'); };
  const broken = { all: () => ({}), load: down, get: down, put: down, take: down };
  const ref = createReferee({ entities: refEntities, providers: twoModels, store: broken, dailyLimit: 1, fetchImpl: fakeAi(yes) });
  assert.equal((await ref.judge(refQ, 'ichigo')).matched, true);
  assert.equal(await ref.judge(refQ, 'somebody'), null, 'the daily limit still holds');
  assert.equal((await ref.overrule(refQ, 'ichigo', false, true)).saved, false, 'a failed save is admitted');

  const shared = { all: () => ({}), load: async () => ({}), put: async () => {}, take: async () => true, get: async () => ({ valid: true, canonical: 'Ichigo', model: 'human', reason: '' }) };
  const other = createReferee({ entities: refEntities, providers: twoModels, store: shared, fetchImpl: fakeAi(new Error('must not be called')) });
  assert.equal((await other.judge(refQ, 'ichigo')).matched, true);
});

await testAsync('Passwords: locked until sign-in, roles, forged cookies, and guessing limits', async () => {
  const auth = createAuth({ friendPassword: 'friend-pw', ownerPassword: 'owner-pw', secret: 's', hosted: true });
  const server = createServer({ auth });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (url, body, headers = {}) =>
    fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  const login = async (password) => (await call('/api/login', { password })).headers.get('set-cookie');
  try {
    assert.equal((await call('/api/health').then((r) => r.json())).locked, true);
    assert.equal((await call('/api/rooms', { nickname: 'x' })).status, 401);
    assert.equal((await call('/api/judge', { questionId: 'a', answer: 'b' })).status, 401);
    const friend = await login('friend-pw');
    const owner = await login('owner-pw');
    assert.ok(/HttpOnly/.test(friend) && /Secure/.test(friend) && /SameSite=Lax/.test(friend));
    const jar = (c) => ({ cookie: c.split(';')[0] });
    assert.equal((await call('/api/rooms', { nickname: 'x' }, jar(friend))).status, 201);
    assert.deepEqual(await call('/api/health', null, jar(friend)).then((r) => r.json()).then((h) => [h.owner, h.locked]), [false, false]);
    assert.equal((await call('/api/health', null, jar(owner)).then((r) => r.json())).owner, true);
    const forged = jar(friend).cookie.replace('friend.', 'owner.');
    assert.equal((await call('/api/health', null, { cookie: forged }).then((r) => r.json())).locked, true);
    assert.equal((await call('/api/overrule', { questionId: QUESTIONS[0].id, answer: 'x', valid: true }, jar(friend))).status, 403);
    assert.equal((await call('/api/health', null, { ...jar(owner), origin: 'https://evil.example' }).then((r) => r.json())).owner, false);
    for (let i = 0; i < 8; i++) assert.equal((await call('/api/login', { password: `guess${i}` })).status, 401);
    assert.equal((await call('/api/login', { password: 'friend-pw' })).status, 429);
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
  const req = (cookie, host = 'localhost:3000') => ({ headers: { cookie, host }, socket: { remoteAddress: '127.0.0.1' } });
  assert.equal(createAuth({ hosted: true }).allowed(req('')), false, 'online without a password stays locked');
  assert.equal(createAuth({ hosted: true }).isOwner(req('')), false, 'nobody online is the local owner');
  assert.equal(createAuth().allowed(req('')) && createAuth().isOwner(req('')), true, 'your own computer needs no setup');
  const old = createAuth({ friendPassword: 'a', secret: 's' }).login(req(''), 'a').cookie.split(';')[0];
  assert.ok(createAuth({ friendPassword: 'a', secret: 's' }).session(req(old)));
  assert.equal(createAuth({ friendPassword: 'b', secret: 's' }).session(req(old)), null, 'a new password signs everyone out');
});

test('AI speed limit is per player, with a total cap', () => {
  const allow = createLimiter({ perPlayer: 2, total: 3 });
  assert.deepEqual([allow('a'), allow('a'), allow('a'), allow('b'), allow('c')], [true, true, false, true, false]);
});

test('Looking back: the full list shows every answer, and the examples are ones you did not give', () => {
  for (const q of QUESTIONS) {
    const groups = groupAnswers(q.answers);
    assert.equal(groups.reduce((n, g) => n + g.answers.length, 0), q.answers.length, `${q.id} hides some answers`);
    assert.ok(groups.every((g) => g.tier.range), q.id);
    const mine = q.answers[0].canonical;
    for (const own of [null, mine]) {
      const picks = pickExamples(q, own);
      assert.equal(new Set(picks.map((a) => a.canonical)).size, 3, q.id);
      assert.ok(!own || picks.every((a) => a.canonical !== own), `${q.id} suggests your own answer`);
      assert.ok(picks[0].depth <= picks[1].depth && picks[1].depth <= picks[2].depth, q.id);
      const others = q.answers.filter((a) => a.canonical !== own);
      assert.equal(picks[2].depth, Math.max(...others.map((a) => a.depth)), `${q.id} leaves out the best answer`);
    }
  }
});

await testAsync('Leaderboard: the server does the scoring, answers stay hidden until you finish, and only the first run counts', async () => {
  const day = new Date().toISOString().slice(0, 10);
  const questions = getDailyQuestions(day);
  const run = (at) => questions.map((q) => ({ questionId: q.id, answer: q.answers[Math.min(at, q.answers.length - 1)].canonical, depth: 1000 }));
  const expected = (at) => questions.reduce((sum, q) => sum + matchAnswer(q, q.answers[Math.min(at, q.answers.length - 1)].canonical).depth, 0);
  const judged = [];
  const referee = {
    providers: [], cached: () => null,
    judge: async (q, input) => (judged.push(input), input === 'offline' ? null : { matched: input === 'odd one', canonical: 'Odd One', depth: 440 })
  };
  const server = createServer({ referee });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const post = async (body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/board`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ day, ...body }) });
    return { status: res.status, ...(await res.json()) };
  };
  const [ann, bob, cat, dan] = ['a', 'b', 'c', 'd'].map((c) => c.repeat(32));
  try {
    assert.deepEqual((await post({ key: ann, nickname: 'Ann' })).rows, []);
    const first = await post({ key: ann, nickname: 'Ann', buddyId: 'shinobi-squid', answers: run(0), total: 7000 });
    assert.equal(first.rows[0].total, expected(0), 'a claimed score is ignored');
    assert.ok(first.finished && first.rows[0].you && first.rows[0].results.length === 7);

    const peek = await post({ key: bob, nickname: 'Bob' });
    assert.equal(peek.finished, false);
    assert.deepEqual([peek.rows[0].total, peek.rows[0].results, peek.rows[0].you], [expected(0), null, false], 'totals show, answers do not');
    assert.ok(!JSON.stringify(peek).includes(ann) && !('id' in peek.rows[0]), 'nobody learns another player\'s key or id');

    const second = await post({ key: bob, nickname: 'Bob', answers: run(8) });
    assert.deepEqual(second.rows.map((r) => [r.nickname, r.rank]), [['Bob', 1], ['Ann', 2]]);
    const again = await post({ key: ann, nickname: 'Annie', answers: run(20) });
    assert.deepEqual(again.rows.map((r) => [r.nickname, r.total]), [['Bob', expected(8)], ['Annie', expected(0)]], 'a rename shows, a second run does not');

    const odd = run(0);
    odd[2].answer = 'odd one';
    odd[3].answer = '';
    const cats = await post({ key: cat, nickname: 'Cat', answers: odd });
    const row = cats.rows.find((r) => r.you);
    assert.deepEqual([row.results[2], row.results[3]], [{ canonical: 'Odd One', depth: 440 }, { canonical: null, depth: 0 }]);
    assert.deepEqual(judged, ['odd one'], 'only answers that are not on the list go to the referee');

    odd[2].answer = 'offline';
    assert.equal((await post({ key: dan, nickname: 'Dan', answers: odd })).status, 503, 'an unchecked answer waits instead of scoring 0');
    assert.equal((await post({ key: dan, nickname: 'Dan', answers: run(0).reverse() })).status, 400);
    assert.equal((await post({ key: 'short', nickname: 'Dan' })).status, 400);
    for (const wrong of ['2020-01-01', '2099-01-01', 'today', null]) assert.equal((await post({ key: dan, day: wrong })).status, 400, String(wrong));
    assert.equal((await post({ key: dan })).rows.length, 3, 'nothing refused was saved');
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }

  const down = createServer({ store: { getScores: async () => { throw new Error('db down'); } } });
  await new Promise((resolve) => down.listen(0, '127.0.0.1', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${down.address().port}/api/board`, { method: 'POST', body: JSON.stringify({ day, key: ann }) });
    assert.equal(res.status, 503);
    assert.ok(!(await res.text()).includes('db down'));
  } finally {
    down.closeAllConnections?.();
    await new Promise((r) => down.close(r));
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anikrillion-board-'));
  const file = path.join(dir, 's.json');
  fs.writeFileSync(file, JSON.stringify({ verdicts: { k: { valid: true } }, usage: { date: '', count: 0 } }));
  await fileStore(file).putScore(day, { id: 'x', nickname: 'X', buddyId: 'b', total: 5, results: [], at: 1 });
  assert.equal((await fileStore(file).getScores(day))[0].total, 5, 'an older save file still works');
  assert.ok(await fileStore(file).get('k'), 'rulings are kept');
  fs.rmSync(dir, { recursive: true, force: true });
});

await testAsync('Files: a browser with the current version downloads nothing, and an edited file is sent again', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anikrillion-site-'));
  const site = path.join(dir, 'public');
  fs.mkdirSync(path.join(site, 'js'), { recursive: true });
  const js = 'export const x = "naruto";\n'.repeat(500);
  fs.writeFileSync(path.join(site, 'index.html'), '<h1>home</h1>');
  fs.writeFileSync(path.join(site, 'js', 'a.js'), js);
  fs.writeFileSync(path.join(site, 'pic.png'), Buffer.from([1, 2, 3]));
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'secret');
  const files = createStatic(site);
  await files.warmUp();
  const server = http.createServer((req, res) => files.serve(req, res, new URL(req.url, 'http://x').pathname));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  // fetch() unpacks and hides the encoding, so ask by hand
  const get = (url, headers = {}) => new Promise((resolve, reject) => {
    http.get({ port: server.address().port, host: '127.0.0.1', path: url, headers }, (res) => {
      const parts = [];
      res.on('data', (p) => parts.push(p)).on('end', () => resolve({ status: res.statusCode, h: res.headers, body: Buffer.concat(parts) }));
    }).on('error', reject);
  });
  try {
    const br = await get('/js/a.js', { 'accept-encoding': 'gzip, deflate, br' });
    assert.deepEqual([br.status, br.h['content-encoding'], br.h['cache-control'], br.h.vary], [200, 'br', 'no-cache', 'Accept-Encoding']);
    assert.equal(zlib.brotliDecompressSync(br.body).toString(), js);
    const gz = await get('/js/a.js', { 'accept-encoding': 'gzip, br;q=0' });
    assert.equal(gz.h['content-encoding'], 'gzip');
    assert.equal(zlib.gunzipSync(gz.body).toString(), js);
    const raw = await get('/js/a.js');
    assert.deepEqual([raw.h['content-encoding'], raw.body.toString()], [undefined, js]);
    assert.match(raw.h['content-type'], /javascript/);

    const same = await get('/js/a.js', { 'if-none-match': br.h.etag, 'accept-encoding': 'br' });
    assert.deepEqual([same.status, same.body.length, same.h.etag], [304, 0, br.h.etag]);
    assert.equal((await get('/js/a.js', { 'if-none-match': 'W/"old"' })).status, 200);
    fs.writeFileSync(path.join(site, 'js', 'a.js'), 'export const x = "bleach";');
    const edited = await get('/js/a.js', { 'if-none-match': br.h.etag });
    assert.deepEqual([edited.status, edited.body.toString()], [200, 'export const x = "bleach";']);

    assert.deepEqual([(await get('/pic.png', { 'accept-encoding': 'br' })).body.length, (await get('/')).body.toString()], [3, '<h1>home</h1>']);
    assert.equal((await get('/room/abc')).body.toString(), '<h1>home</h1>');
    assert.equal((await get('/js/missing.js')).status, 404);
    assert.equal((await get('/js')).body.toString(), '<h1>home</h1>', 'a folder is not a file');
    for (const bad of ['/..%2fsecret.txt', '/%2e%2e/secret.txt', '/..%5csecret.txt', '/%00', '/%zz']) {
      const res = await get(bad);
      assert.ok(res.status >= 400 || res.body.toString() === '<h1>home</h1>', bad);
      assert.ok(!res.body.toString().includes('secret'), bad);
    }
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`\nAll ${passed} tests passed! 🌊\n`);
