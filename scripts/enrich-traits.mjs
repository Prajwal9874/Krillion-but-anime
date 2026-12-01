import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv } from './lib/env.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const ALLOWED_HAIR_COLORS = new Set([
  'white', 'black', 'blonde', 'red', 'blue', 'green',
  'pink', 'purple', 'brown', 'orange', 'bald', 'other'
]);

export const ALLOWED_VISUAL_TRAITS = new Set([
  'glasses', 'mask', 'face_scar', 'special_eyes', 'eyepatch_or_blind', 'non_human'
]);

export const ALLOWED_ARCHETYPES = new Set([
  'mentor', 'villain', 'antihero', 'overpowered', 'mascot', 'chef', 'dragon', 'sibling_pair'
]);

const MIN_CONFIDENCE = 0.75;

function parseJsonStrict(raw) {
  if (raw && typeof raw === 'object') return raw;
  const text = String(raw || '').trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return JSON.parse(fenced ? fenced[1].trim() : text);
}

/**
 * Strictly validate an LLM JSON response against the closed trait schema.
 * Throws if unknown tags or invalid types are returned so the caller can retry.
 */
export function validateTraitResponse(rawInput) {
  const obj = parseJsonStrict(rawInput);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('Response must be a JSON object');
  }

  const confidence = Number(obj.confidence);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new Error(`Invalid confidence: ${obj.confidence}`);
  }

  let hairColor = obj.hairColor ?? null;
  if (hairColor !== null) {
    if (typeof hairColor !== 'string' || !ALLOWED_HAIR_COLORS.has(hairColor)) {
      throw new Error(`Invalid hairColor outside allowlist: ${hairColor}`);
    }
  }

  if (!Array.isArray(obj.visual)) {
    throw new Error('visual must be an array');
  }
  const visual = [];
  for (const v of obj.visual) {
    if (typeof v !== 'string' || !ALLOWED_VISUAL_TRAITS.has(v)) {
      throw new Error(`Invalid visual tag outside allowlist: ${v}`);
    }
    if (!visual.includes(v)) visual.push(v);
  }

  if (!Array.isArray(obj.archetype)) {
    throw new Error('archetype must be an array');
  }
  const archetype = [];
  for (const a of obj.archetype) {
    if (typeof a !== 'string' || !ALLOWED_ARCHETYPES.has(a)) {
      throw new Error(`Invalid archetype tag outside allowlist: ${a}`);
    }
    if (!archetype.includes(a)) archetype.push(a);
  }

  // Confidence filtering: never attach uncertain guesses
  if (confidence < MIN_CONFIDENCE) {
    return {
      hairColor: null,
      visual: [],
      archetype: [],
      confidence,
      filteredLowConfidence: true
    };
  }

  return {
    hairColor,
    visual,
    archetype,
    confidence,
    filteredLowConfidence: false
  };
}

function buildPrompt(char) {
  return [
    'Classify this anime character using ONLY the closed JSON schema below.',
    'If you are unsure about any attribute, omit it (use null for hairColor, [] for arrays, or lower confidence below 0.75). Never guess.',
    '',
    'Allowed hairColor (single string or null):',
    '["white", "black", "blonde", "red", "blue", "green", "pink", "purple", "brown", "orange", "bald", "other"]',
    '',
    'Allowed visual (array):',
    '["glasses", "mask", "face_scar", "special_eyes", "eyepatch_or_blind", "non_human"]',
    '',
    'Allowed archetype (array):',
    '["mentor", "villain", "antihero", "overpowered", "mascot", "chef", "dragon", "sibling_pair"]',
    '',
    'Output strictly JSON with keys: hairColor, visual, archetype, confidence (0..1).',
    '',
    `Character: ${char.name}`,
    `Primary Anime: ${char.primaryAnimeTitle || 'Unknown'}`,
    `Gender: ${char.gender || 'Unknown'}`,
    `Description: ${(char.description || '').slice(0, 700) || 'No description provided.'}`
  ].join('\n');
}

export async function callLlmForCharacter(char, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const llmApiUrl = options.llmApiUrl ?? process.env.LLM_API_URL;
  const llmApiKey = options.llmApiKey ?? process.env.LLM_API_KEY;
  const llmModel = options.llmModel ?? process.env.LLM_MODEL ?? 'gpt-4o-mini';
  const ollamaUrl = options.ollamaUrl ?? process.env.OLLAMA_URL ?? 'http://localhost:11434';
  const ollamaModel = options.ollamaModel ?? process.env.OLLAMA_MODEL ?? 'llama3.1:8b';
  const maxRetries = options.maxRetries ?? 2;

  const userPrompt = buildPrompt(char);
  const systemPrompt =
    'You are a precise anime character metadata tagger. Respond ONLY with valid JSON matching the requested schema.';

  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      let rawText = '';
      if (llmApiUrl && llmApiUrl.trim()) {
        const endpoint = llmApiUrl.includes('/chat/completions')
          ? llmApiUrl.trim()
          : `${llmApiUrl.replace(/\/+$/, '')}/v1/chat/completions`;
        const headers = { 'Content-Type': 'application/json' };
        if (llmApiKey && llmApiKey.trim()) {
          headers.Authorization = `Bearer ${llmApiKey.trim()}`;
        }
        const res = await fetchImpl(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: llmModel,
            temperature: 0,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt }
            ]
          })
        });
        if (!res.ok) {
          throw new Error(`LLM API HTTP ${res.status}`);
        }
        const json = await res.json();
        rawText = json?.choices?.[0]?.message?.content || '';
      } else {
        const endpoint = `${ollamaUrl.replace(/\/+$/, '')}/api/chat`;
        const res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: ollamaModel,
            stream: false,
            format: 'json',
            options: { temperature: 0 },
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt }
            ]
          })
        });
        if (!res.ok) {
          throw new Error(`Ollama HTTP ${res.status}`);
        }
        const json = await res.json();
        rawText = json?.message?.content || '';
      }

      return validateTraitResponse(rawText);
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr || new Error('Failed to classify character');
}

function charScore(c) {
  return 0.7 * Math.log1p(c.favourites || 0) + 0.3 * Math.log1p(c.animePopularity || 0);
}

export async function enrichTraits({
  rootDir = ROOT_DIR,
  limit = 3000,
  checkpointEvery = 25,
  fetchImpl = globalThis.fetch,
  llmConfig = {}
} = {}) {
  const dataDir = path.join(rootDir, 'data');
  const entitiesPath = path.join(dataDir, 'entities.json');
  const traitsPath = path.join(dataDir, 'traits.json');

  if (!fs.existsSync(entitiesPath)) {
    throw new Error('data/entities.json not found. Run "npm run fetch:anilist" first.');
  }

  const entities = JSON.parse(fs.readFileSync(entitiesPath, 'utf8'));
  let traitsStore = {
    updatedAt: null,
    characters: {}
  };
  if (fs.existsSync(traitsPath)) {
    traitsStore = JSON.parse(fs.readFileSync(traitsPath, 'utf8'));
    traitsStore.characters = traitsStore.characters || {};
  }

  const rankedChars = (entities.characters || [])
    .slice()
    .sort((a, b) => charScore(b) - charScore(a))
    .slice(0, limit);

  const pending = rankedChars.filter((c) => !traitsStore.characters[String(c.id)]);
  console.log(`🧠 Trait enrichment: ${rankedChars.length} top characters (${pending.length} pending, ${rankedChars.length - pending.length} cached).`);

  const saveCheckpoint = () => {
    traitsStore.updatedAt = new Date().toISOString();
    fs.writeFileSync(traitsPath, JSON.stringify(traitsStore, null, 2));
  };

  let processed = 0;
  for (const ch of pending) {
    try {
      const classified = await callLlmForCharacter(ch, { fetchImpl, ...llmConfig });
      traitsStore.characters[String(ch.id)] = {
        id: ch.id,
        name: ch.name,
        ...classified
      };
    } catch (err) {
      console.warn(`  ⚠️ Skipping ${ch.name} (${ch.id}): ${err.message}`);
      traitsStore.characters[String(ch.id)] = {
        id: ch.id,
        name: ch.name,
        hairColor: null,
        visual: [],
        archetype: [],
        confidence: 0,
        error: err.message
      };
    }

    processed += 1;
    if (processed % checkpointEvery === 0) {
      saveCheckpoint();
      console.log(`  💾 Checkpoint saved (${processed}/${pending.length})`);
    }
  }

  saveCheckpoint();
  console.log(`✅ Trait enrichment complete. Total stored: ${Object.keys(traitsStore.characters).length}`);
  return traitsStore;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  loadEnv(ROOT_DIR);
  const limitArg = process.argv.find((a) => a.startsWith('--limit='));
  const limit = limitArg ? Number(limitArg.split('=')[1]) : 3000;

  enrichTraits({ limit }).catch((err) => {
    console.error('❌ Enrichment failed:', err);
    process.exit(1);
  });
}
