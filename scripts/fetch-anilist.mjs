import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv } from './lib/env.mjs';
import {
  normalizeAlias,
  generateAnimeAliases,
  generateCharacterAliases,
  stripHtmlDescription
} from './lib/normalize.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const ANILIST_ENDPOINT = 'https://graphql.anilist.co';

export const ANILIST_QUERY = `
query FetchAnimePage($page: Int!, $perPage: Int!) {
  Page(page: $page, perPage: $perPage) {
    pageInfo {
      currentPage
      hasNextPage
      lastPage
    }
    media(type: ANIME, sort: POPULARITY_DESC, isAdult: false) {
      id
      title {
        romaji
        english
        native
      }
      synonyms
      format
      episodes
      seasonYear
      status
      startDate { year }
      endDate { year }
      countryOfOrigin
      source
      popularity
      favourites
      genres
      tags {
        name
        rank
        isMediaSpoiler
      }
      studios(isMain: true) {
        nodes {
          id
          name
        }
      }
      relations {
        edges {
          relationType
          node {
            id
            type
            format
            popularity
          }
        }
      }
      characters(sort: [ROLE, FAVOURITES_DESC], perPage: 25) {
        edges {
          role
          node {
            id
            name {
              full
              native
              alternative
            }
            gender
            age
            favourites
            description
          }
          voiceActors(language: JAPANESE, sort: FAVOURITES_DESC) {
            id
            name {
              full
            }
            favourites
          }
        }
      }
    }
  }
}
`;

// The main download gets 25 characters per entry. This one gets the rest, 25 at a time.
export const DEEP_QUERY = `
query DeepCast($ids: [Int], $charPage: Int!) {
  Page(page: 1, perPage: 50) {
    media(type: ANIME, id_in: $ids) {
      id
      characters(sort: [ROLE, FAVOURITES_DESC], page: $charPage, perPage: 25) {
        pageInfo { hasNextPage }
        edges {
          role
          node { id name { full native alternative } gender age favourites description }
          voiceActors(language: JAPANESE, sort: FAVOURITES_DESC) { id name { full } favourites }
        }
      }
    }
  }
}
`;

// Adds when each entry started and ended, for downloads made before those were included
export const DATES_QUERY = `
query AirDates($ids: [Int]) {
  Page(page: 1, perPage: 50) {
    media(type: ANIME, id_in: $ids) { id status startDate { year } endDate { year } }
  }
}
`;

const CAST_PAGE = 25;
const MIN_FAVOURITES = 5; // side characters below this are too obscure to be fair answers

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

/**
 * Fetch one GraphQL page with respectful rate-limiting and 429 retry/backoff.
 */
export async function postAniListQuery({
  endpoint = ANILIST_ENDPOINT,
  query = ANILIST_QUERY,
  variables,
  token = process.env.ANILIST_TOKEN,
  fetchImpl = globalThis.fetch,
  maxRetries = 5,
  baseBackoffMs = 5000
}) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json'
  };
  if (token && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables })
    });

    const remainingHeader = res.headers.get('x-ratelimit-remaining');
    const resetHeader = res.headers.get('x-ratelimit-reset');
    const retryAfterHeader = res.headers.get('retry-after');

    const rateInfo = {
      remaining: remainingHeader !== null ? Number(remainingHeader) : null,
      resetEpochSec: resetHeader !== null ? Number(resetHeader) : null
    };

    if (res.status === 429) {
      const retrySec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      const waitMs = Number.isFinite(retrySec) && retrySec > 0
        ? retrySec * 1000 + 400
        : baseBackoffMs * Math.pow(2, attempt);
      if (attempt === maxRetries) {
        throw new Error(`AniList 429 rate-limited after ${maxRetries + 1} attempts`);
      }
      console.warn(`  ⏳ HTTP 429 received. Waiting ${(waitMs / 1000).toFixed(1)}s before retry...`);
      await sleep(waitMs);
      continue;
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (res.status >= 500 && attempt < maxRetries) {
        const waitMs = baseBackoffMs * Math.pow(2, attempt);
        console.warn(`  ⚠️ HTTP ${res.status}. Retrying in ${(waitMs / 1000).toFixed(1)}s...`);
        await sleep(waitMs);
        continue;
      }
      throw new Error(`AniList HTTP ${res.status}: ${text.slice(0, 300)}`);
    }

    const json = await res.json();
    if (json.errors?.length) {
      throw new Error(`AniList GraphQL error: ${json.errors.map((e) => e.message).join('; ')}`);
    }

    return { data: json.data, rateInfo };
  }

  throw new Error('Exhausted AniList request retries');
}

/**
 * Normalize raw AniList media dump into deduplicated entities.json structure.
 */
export function normalizeRawToEntities(rawMediaList) {
  const rawById = new Map();
  for (const m of rawMediaList) {
    if (m && m.id) rawById.set(m.id, m);
  }

  // First pass: trace PREQUEL / PARENT edges for franchise deduplication
  const parentLinkMap = new Map(); // childId -> parentId
  for (const m of rawById.values()) {
    const edges = m.relations?.edges || [];
    const upstream = edges.filter(
      (e) =>
        (e.relationType === 'PREQUEL' || e.relationType === 'PARENT') &&
        e.node &&
        (!e.node.type || e.node.type === 'ANIME')
    );
    if (upstream.length > 0) {
      // Prefer PREQUEL over PARENT, and higher popularity if multiple
      upstream.sort((a, b) => {
        if (a.relationType !== b.relationType) {
          return a.relationType === 'PREQUEL' ? -1 : 1;
        }
        return (b.node.popularity || 0) - (a.node.popularity || 0);
      });
      parentLinkMap.set(m.id, upstream[0].node.id);
    }
  }

  function findFranchiseRoot(id) {
    const visited = new Set([id]);
    let cur = id;
    while (parentLinkMap.has(cur)) {
      const next = parentLinkMap.get(cur);
      if (!next || visited.has(next)) break;
      visited.add(next);
      if (!rawById.has(next)) {
        // Upstream exists on AniList even if outside top N dump
        return next;
      }
      cur = next;
    }
    return cur;
  }

  const animeList = [];
  const studiosMap = new Map();
  const staffMap = new Map();
  const rawCharAccum = new Map(); // charId -> accumulator before global alias pass

  for (const m of rawById.values()) {
    const isSequel = parentLinkMap.has(m.id);
    const franchiseRootId = findFranchiseRoot(m.id);
    const canonical = (m.title?.english || m.title?.romaji || m.title?.native || `Anime #${m.id}`).trim();
    const aliases = generateAnimeAliases(m);

    const studioNodes = m.studios?.nodes || [];
    const studioIds = [];
    const studioNames = [];
    for (const st of studioNodes) {
      if (!st?.id || !st?.name) continue;
      studioIds.push(st.id);
      studioNames.push(st.name);
      if (!studiosMap.has(st.id)) {
        studiosMap.set(st.id, {
          id: st.id,
          name: st.name,
          aliases: [normalizeAlias(st.name)].filter(Boolean),
          animeIds: [],
          topPopularity: 0
        });
      }
      const sRec = studiosMap.get(st.id);
      sRec.animeIds.push(m.id);
      if ((m.popularity || 0) > sRec.topPopularity) {
        sRec.topPopularity = m.popularity || 0;
      }
    }

    const cleanTags = (m.tags || [])
      .filter((t) => t && !t.isMediaSpoiler)
      .map((t) => ({ name: t.name, rank: t.rank || 0 }));

    animeList.push({
      id: m.id,
      titleRomaji: m.title?.romaji || null,
      titleEnglish: m.title?.english || null,
      titleNative: m.title?.native || null,
      canonical,
      aliases,
      format: m.format || null,
      episodes: m.episodes ?? null,
      seasonYear: m.seasonYear ?? m.startDate?.year ?? null,
      status: m.status || null,
      startYear: m.startDate?.year ?? m.seasonYear ?? null,
      endYear: m.endDate?.year ?? null,
      countryOfOrigin: m.countryOfOrigin || null,
      source: m.source || null,
      popularity: m.popularity || 0,
      favourites: m.favourites || 0,
      genres: Array.isArray(m.genres) ? m.genres : [],
      tags: cleanTags,
      studioIds,
      studioNames,
      isSequel,
      franchiseRootId
    });

    // Characters & Voice Actors
    const charEdges = m.characters?.edges || [];
    for (const edge of charEdges) {
      const node = edge?.node;
      if (!node?.id || !node?.name?.full) continue;
      const role = edge.role || 'SUPPORTING';
      const fav = node.favourites || 0;

      // Filter out ultra-obscure background characters
      const keep = role === 'MAIN' || (role === 'SUPPORTING' && fav >= MIN_FAVOURITES);
      if (!keep) continue;

      if (!rawCharAccum.has(node.id)) {
        rawCharAccum.set(node.id, {
          id: node.id,
          node,
          name: node.name.full.trim(),
          nativeName: node.name.native || null,
          alternatives: Array.isArray(node.name.alternative) ? node.name.alternative.filter(Boolean) : [],
          gender: node.gender || null,
          age: node.age || null,
          favourites: fav,
          description: stripHtmlDescription(node.description || ''),
          animeIds: new Set(),
          rolesByAnime: {},
          primaryAnimeId: m.id,
          primaryAnimeTitle: canonical,
          animePopularity: m.popularity || 0,
          voiceActorIds: new Set()
        });
      }

      const acc = rawCharAccum.get(node.id);
      acc.animeIds.add(m.id);
      acc.rolesByAnime[m.id] = role;
      if ((m.popularity || 0) > acc.animePopularity) {
        acc.animePopularity = m.popularity || 0;
        acc.primaryAnimeId = m.id;
        acc.primaryAnimeTitle = canonical;
      }

      for (const va of edge.voiceActors || []) {
        if (!va?.id || !va?.name?.full) continue;
        acc.voiceActorIds.add(va.id);
        if (!staffMap.has(va.id)) {
          const vaName = va.name.full.trim();
          const parts = normalizeAlias(vaName).split(' ').filter(Boolean);
          const vaAliases = new Set([normalizeAlias(vaName)]);
          if (parts.length === 2) vaAliases.add(`${parts[1]} ${parts[0]}`);
          staffMap.set(va.id, {
            id: va.id,
            name: vaName,
            aliases: Array.from(vaAliases).filter(Boolean),
            favourites: va.favourites || 0,
            characterIds: new Set(),
            animeIds: new Set()
          });
        }
        const vaRec = staffMap.get(va.id);
        vaRec.characterIds.add(node.id);
        vaRec.animeIds.add(m.id);
      }
    }
  }

  // A single name ("Erza") belongs to the two most popular characters who have it
  const holders = new Map();
  for (const acc of rawCharAccum.values()) {
    for (const tok of new Set(normalizeAlias(acc.name).split(' ').filter((t) => t.length >= 4))) {
      if (!holders.has(tok)) holders.set(tok, []);
      holders.get(tok).push(acc);
    }
  }
  for (const list of holders.values()) list.sort((a, b) => b.favourites - a.favourites);
  const nameRank = (acc) => ({ get: (tok) => (holders.get(tok) || []).indexOf(acc) + 1 });

  const characters = [];
  for (const acc of rawCharAccum.values()) {
    characters.push({
      id: acc.id,
      name: acc.name,
      nativeName: acc.nativeName,
      alternatives: acc.alternatives,
      gender: acc.gender,
      age: acc.age,
      favourites: acc.favourites,
      description: acc.description,
      aliases: generateCharacterAliases(acc.node, nameRank(acc)),
      animeIds: Array.from(acc.animeIds),
      rolesByAnime: acc.rolesByAnime,
      primaryAnimeId: acc.primaryAnimeId,
      primaryAnimeTitle: acc.primaryAnimeTitle,
      animePopularity: acc.animePopularity,
      voiceActorIds: Array.from(acc.voiceActorIds)
    });
  }

  animeList.sort((a, b) => b.popularity - a.popularity);
  characters.sort((a, b) => b.favourites - a.favourites);

  const studios = Array.from(studiosMap.values()).sort((a, b) => b.topPopularity - a.topPopularity);
  const staff = Array.from(staffMap.values())
    .map((s) => ({
      ...s,
      characterIds: Array.from(s.characterIds),
      animeIds: Array.from(s.animeIds)
    }))
    .sort((a, b) => b.favourites - a.favourites);

  return {
    meta: {
      generatedAt: new Date().toISOString(),
      counts: {
        anime: animeList.length,
        rootAnime: animeList.filter((a) => !a.isSequel).length,
        characters: characters.length,
        studios: studios.length,
        staff: staff.length
      }
    },
    anime: animeList,
    characters,
    studios,
    staff
  };
}

export async function fetchDates({ rawDump, save, rpm = 28, post = postAniListQuery }) {
  const byId = new Map(rawDump.media.map((m) => [m.id, m]));
  const todo = rawDump.media.filter((m) => !m.startDate).map((m) => m.id);
  for (let i = 0; i < todo.length; i += 50) {
    const started = Date.now();
    const { data } = await post({ query: DATES_QUERY, variables: { ids: todo.slice(i, i + 50) } });
    for (const { id, status, startDate, endDate } of data?.Page?.media || []) Object.assign(byId.get(id), { status, startDate, endDate });
    save();
    console.log(`📅 Dates: ${Math.min(i + 50, todo.length)}/${todo.length}`);
    const wait = Math.ceil(60000 / Math.max(5, rpm)) - (Date.now() - started);
    if (wait > 0) await sleep(wait);
  }
}

/** Entries of the most popular franchises whose cast was cut off at 25. */
export function pickDeepTargets(media, entities, franchiseCount = 300) {
  const rootOf = new Map(entities.anime.map((a) => [a.id, a.franchiseRootId]));
  const best = new Map();
  for (const m of media) {
    const root = rootOf.get(m.id) ?? m.id;
    best.set(root, Math.max(best.get(root) || 0, m.popularity || 0));
  }
  const top = new Set([...best].sort((a, b) => b[1] - a[1]).slice(0, franchiseCount).map(([root]) => root));
  return media.filter((m) => top.has(rootOf.get(m.id) ?? m.id) && (m.characters?.edges?.length || 0) >= CAST_PAGE && !m.castDone);
}

/** Nothing further down the list can be kept once characters get this obscure. */
export function castIsFinished(edges, hasNextPage) {
  if (!hasNextPage || edges.length === 0) return true;
  const last = edges[edges.length - 1];
  return last.role === 'BACKGROUND' || (last.role === 'SUPPORTING' && (last.node?.favourites || 0) < MIN_FAVOURITES);
}

/** Downloads the rest of the cast. Saves after every request, so it can be stopped and resumed. */
export async function fetchDeepCasts({ rawDump, targets, save, rpm = 28, maxPages = 40, post = postAniListQuery }) {
  const gap = Math.ceil(60000 / Math.max(5, rpm));
  const byId = new Map(rawDump.media.map((m) => [m.id, m]));
  let added = 0;
  for (let page = 2; page <= maxPages; page++) {
    const waiting = targets.filter((m) => !m.castDone && (m.castPage || 1) === page - 1);
    for (let i = 0; i < waiting.length; i += 50) {
      const batch = waiting.slice(i, i + 50);
      const started = Date.now();
      const { data, rateInfo } = await post({ query: DEEP_QUERY, variables: { ids: batch.map((m) => m.id), charPage: page } });
      const got = new Map((data?.Page?.media || []).map((m) => [m.id, m.characters]));
      for (const { id } of batch) {
        const m = byId.get(id);
        const cast = got.get(id);
        const edges = cast?.edges || [];
        const have = new Set(m.characters.edges.map((e) => e.node?.id));
        for (const e of edges) {
          if (!e?.node?.id || have.has(e.node.id)) continue;
          m.characters.edges.push(e);
          added += 1;
        }
        m.castPage = page;
        if (page === maxPages || castIsFinished(edges, cast?.pageInfo?.hasNextPage)) m.castDone = true;
      }
      save();
      console.log(`👥 Cast page ${page}: ${Math.min(i + 50, waiting.length)}/${waiting.length} shows (+${added} characters so far)`);
      let wait = gap - (Date.now() - started);
      if (rateInfo?.remaining !== null && rateInfo?.remaining <= 2 && rateInfo?.resetEpochSec) {
        wait = Math.max(wait, rateInfo.resetEpochSec * 1000 - Date.now() + 600);
      }
      if (wait > 0) await sleep(wait);
    }
  }
  return added;
}

export async function runIngestion({
  rootDir = ROOT_DIR,
  targetCount = Number(process.env.ANILIST_LIMIT || 1800),
  rpm = Number(process.env.ANILIST_RPM || 28),
  fresh = false,
  normalizeOnly = false,
  deep = false,
  dates = false,
  franchiseCount = 300
} = {}) {
  const dataDir = path.join(rootDir, 'data');
  const rawPath = path.join(dataDir, 'raw-anilist.json');
  const entitiesPath = path.join(dataDir, 'entities.json');
  ensureDir(dataDir);

  let rawDump = {
    updatedAt: null,
    lastPage: 0,
    hasNextPage: true,
    media: []
  };

  if (!fresh && fs.existsSync(rawPath)) {
    rawDump = JSON.parse(fs.readFileSync(rawPath, 'utf8'));
    console.log(`📦 Loaded checkpoint: ${rawDump.media.length} anime across ${rawDump.lastPage} pages.`);
  }

  if (!normalizeOnly) {
    const minIntervalMs = Math.ceil(60000 / Math.max(5, rpm));
    const perPage = 50;
    const seenIds = new Set(rawDump.media.map((m) => m.id));
    let page = (rawDump.lastPage || 0) + 1;

    while (rawDump.media.length < targetCount && rawDump.hasNextPage) {
      const reqStart = Date.now();
      console.log(`🌊 Fetching AniList page ${page} (${rawDump.media.length}/${targetCount} anime)...`);
      const { data, rateInfo } = await postAniListQuery({
        variables: { page, perPage }
      });

      const pageObj = data?.Page;
      const items = pageObj?.media || [];
      for (const item of items) {
        if (item?.id && !seenIds.has(item.id)) {
          seenIds.add(item.id);
          rawDump.media.push(item);
        }
      }

      rawDump.lastPage = page;
      rawDump.hasNextPage = Boolean(pageObj?.pageInfo?.hasNextPage);
      rawDump.updatedAt = new Date().toISOString();
      fs.writeFileSync(rawPath, JSON.stringify(rawDump));

      if (!rawDump.hasNextPage || rawDump.media.length >= targetCount) break;
      page += 1;

      // Respectful throttle + X-RateLimit header awareness
      let delayMs = minIntervalMs - (Date.now() - reqStart);
      if (rateInfo.remaining !== null && rateInfo.remaining <= 2 && rateInfo.resetEpochSec) {
        const untilReset = rateInfo.resetEpochSec * 1000 - Date.now() + 600;
        delayMs = Math.max(delayMs, untilReset);
      }
      if (delayMs > 0) await sleep(delayMs);
    }
  }

  if (dates) await fetchDates({ rawDump, rpm, save: () => fs.writeFileSync(rawPath, JSON.stringify(rawDump)) });

  if (deep) {
    const targets = pickDeepTargets(rawDump.media, normalizeRawToEntities(rawDump.media), franchiseCount);
    console.log(`👥 Getting full casts for ${targets.length} entries...`);
    await fetchDeepCasts({ rawDump, targets, rpm, save: () => fs.writeFileSync(rawPath, JSON.stringify(rawDump)) });
  }

  console.log(`🔧 Normalizing ${rawDump.media.length} anime into data/entities.json...`);
  const entities = normalizeRawToEntities(rawDump.media);
  fs.writeFileSync(entitiesPath, JSON.stringify(entities));
  console.log('✅ Entities saved:', entities.meta.counts);
  return entities;
}

// CLI entry
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  loadEnv(ROOT_DIR);
  const args = new Set(process.argv.slice(2));
  const limitArg = process.argv.find((a) => a.startsWith('--limit='));
  const targetCount = limitArg ? Number(limitArg.split('=')[1]) : Number(process.env.ANILIST_LIMIT || 1800);

  runIngestion({
    targetCount,
    fresh: args.has('--fresh'),
    normalizeOnly: args.has('--normalize-only') || args.has('--deep') || args.has('--dates'),
    deep: args.has('--deep'),
    dates: args.has('--dates'),
    franchiseCount: Number(process.argv.find((a) => a.startsWith('--series='))?.split('=')[1] || 300)
  }).catch((err) => {
    console.error('❌ Ingestion failed:', err);
    process.exit(1);
  });
}
