import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

import { QUESTIONS, PACKS } from '../public/js/data/questions.js';
import { DIVE_BUDDIES, getTierForDepth, getOverallRank } from '../public/js/data/buddies.js';
import {
  matchAnswer,
  getDailyQuestions,
  getQuestionsForSeed,
  encodeChallenge,
  decodeChallenge
} from '../public/js/engine/matcher.js';
import { createServer } from '../server.js';
import { CURATED_QUESTIONS } from '../rules/curatedQuestions.js';
import { DYNAMIC_RULES, generateProceduralQuestions } from '../rules/dynamicQuestions.js';
import { normalizeRawToEntities, postAniListQuery } from '../scripts/fetch-anilist.mjs';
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

console.log('\nRunning Anikrillion verification suite...\n');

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
      assert.ok(Number.isFinite(a.depth) && a.depth >= 1 && a.depth <= 1000, `Invalid depth ${a.depth} on ${q.id}`);
      assert.ok(Number.isFinite(a.pct) && a.pct > 0 && a.pct <= 100, `Invalid pct ${a.pct} on ${q.id}`);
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
  assert.equal(itachi.depth, 95);

  const juzo = matchAnswer(akatsukiQ, 'juzo biwa');
  assert.equal(juzo.matched, true);
  assert.equal(juzo.depth, 980);
  assert.equal(juzo.tier.id, 'krillion');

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

test('Tiers, ranks, and buddies definitions', () => {
  assert.equal(getTierForDepth(0).id, 'miss');
  assert.equal(getTierForDepth(120).id, 'plankton');
  assert.equal(getTierForDepth(350).id, 'schooler');
  assert.equal(getTierForDepth(600).id, 'rare');
  assert.equal(getTierForDepth(820).id, 'deep-cut');
  assert.equal(getTierForDepth(950).id, 'krillion');
  assert.equal(getOverallRank(6200, 7).title, 'Abyssal Otaku Legend');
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
});

await testAsync('Offline LLM trait enricher retries invalid schema & writes resumable checkpoints', async () => {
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

  let reqCount = 0;
  const mockLlm = http.createServer((req, res) => {
    reqCount += 1;
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      // First attempt returns an invalid hairColor to verify retry behavior
      const payload =
        reqCount === 1
          ? { hairColor: 'silver_sparkle', visual: [], archetype: [], confidence: 0.9 }
          : body.includes('Satoru Gojo')
            ? { hairColor: 'white', visual: ['special_eyes'], archetype: ['mentor', 'overpowered'], confidence: 0.96 }
            : { hairColor: 'blonde', visual: ['glasses'], archetype: ['mentor'], confidence: 0.92 };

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
    assert.equal(reqCount, 3); // 1 invalid + 2 valid
    assert.equal(store.characters['1'].hairColor, 'white');
    assert.deepEqual(store.characters['2'].visual, ['glasses']);

    // Re-running should skip already cached characters (0 extra LLM calls)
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
  // Pool calibration sums pct to 100.0 and maps depth 50..1000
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
  assert.equal(pool[0].depth, 50);
  assert.equal(pool[2].depth, 1000);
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
    assert.ok(html.includes('ANIKRILLION'));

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

    const ans2 = await fetch(`${baseUrl}/api/rooms/${created.code}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: joined.playerId, answer: 'naruto' })
    });
    assert.equal(ans2.status, 200);

    await new Promise((r) => setTimeout(r, 120));
    const revealEvent = events.findLast((e) => e.phase === 'reveal');
    assert.ok(revealEvent && revealEvent.reveal, 'Expected auto-reveal after all players submitted');
    assert.equal(revealEvent.reveal.submissions.length, 2);

    sseReq.destroy();
    sseReq2.destroy();
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

console.log(`\nAll ${passed} tests passed! 🌊\n`);
