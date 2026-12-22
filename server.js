import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import zlib from 'node:zlib';

import { PACKS, QUESTIONS } from './public/js/data/questions.js';
import { createReferee, providersFromEnv } from './referee.js';
import { createAuth, createLimiter } from './server/auth.js';
import { createBoard } from './server/board.js';
import { memoryStore, storeFromEnv } from './server/store.js';
import { loadEnv } from './scripts/lib/env.mjs';
import { matchAnswer, normalizeText, getQuestionsForSeed } from './public/js/engine/matcher.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const ANIME_CODES = [
  'GOJO', 'NAMI', 'ZORO', 'ANYA', 'EREN', 'LEVI', 'DEKU', 'KIRA',
  'MOMO', 'GOKU', 'SORA', 'YUTA', 'TOJI', 'MAKI', 'REZE', 'VASH',
  'KAGU', 'NEKO', 'KRIL', 'MECH', 'NERV', 'SEIY', 'SHIN', 'OBIT'
];

// Set when the game is started for real; tests pass their own
let referee = null;
let auth = createAuth();
let judgeAllowed = createLimiter();
let boardAllowed = createLimiter();
let board = null;
let hostGraceMs = 10000; // how long a host may be gone (a refresh, a phone call) before someone else takes over

const QUESTION_IDS = new Set(QUESTIONS.map((q) => q.id));
const JOIN_LIMIT = 512 * 1024; // joining sends the list of questions you've already been asked

/** Counts how many people in the room have been asked each question before. */
function addSeen(room, list) {
  if (!Array.isArray(list)) return;
  for (const id of new Set(list)) {
    if (QUESTION_IDS.has(id)) room.seen.set(id, (room.seen.get(id) || 0) + 1);
  }
}

/** @type {Map<string, any>} */
const rooms = new Map();

function makeId(bytes = 8) {
  return crypto.randomBytes(bytes).toString('hex');
}

function generateRoomCode() {
  const shuffled = ANIME_CODES.slice().sort(() => Math.random() - 0.5);
  for (const code of shuffled) {
    if (!rooms.has(code)) return code;
  }
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += letters[Math.floor(Math.random() * letters.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return makeId(2).toUpperCase();
}

function sanitizeNickname(name) {
  const clean = String(name || '').trim().slice(0, 18);
  return clean || 'Diver';
}

function clampConfig(cfg = {}) {
  const pack = PACKS[cfg.pack] ? cfg.pack : 'all';
  const questionCount = [5, 7, 10].includes(Number(cfg.questionCount)) ? Number(cfg.questionCount) : 7;
  const timerSeconds = [15, 20, 30, 45, 60].includes(Number(cfg.timerSeconds)) ? Number(cfg.timerSeconds) : 30;
  return { pack, questionCount, timerSeconds };
}

function buildPublicRoomState(room, viewerId) {
  const players = Array.from(room.players.values()).map((p) => {
    const lockedIn = room.phase === 'question' ? room.roundSubmissions.has(p.id) : false;
    return {
      id: p.id,
      nickname: p.nickname,
      buddyId: p.buddyId,
      isHost: p.id === room.hostId,
      totalDepth: p.totalDepth,
      connected: p.clients.size > 0,
      lockedIn,
      judging: room.phase === 'question' && Boolean(room.attempts?.get(p.id)?.judging)
    };
  });

  players.sort((a, b) => b.totalDepth - a.totalDepth || (a.isHost ? -1 : 1));

  const currentQ = room.questions[room.roundIndex] || null;
  const base = {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase, // 'lobby' | 'question' | 'reveal' | 'finished'
    config: room.config,
    roundIndex: room.roundIndex,
    totalRounds: room.questions.length,
    roundStartedAt: room.roundStartedAt,
    roundEndsAt: room.roundEndsAt,
    serverNow: Date.now(),
    players
  };

  if (room.phase === 'question' && currentQ) {
    base.currentQuestion = {
      id: currentQ.id,
      pack: currentQ.pack,
      prompt: currentQ.prompt,
      hint: currentQ.hint
    };
    if (viewerId && room.roundSubmissions.has(viewerId)) {
      base.mySubmission = room.roundSubmissions.get(viewerId);
    }
  }

  if (room.phase === 'reveal' && currentQ) {
    const submissions = Array.from(room.players.values()).map((p) => {
      const sub = room.roundSubmissions.get(p.id);
      return {
        playerId: p.id,
        nickname: p.nickname,
        buddyId: p.buddyId,
        rawInput: sub?.rawInput || '',
        matched: sub?.matched || false,
        canonical: sub?.canonical || null,
        depth: sub?.depth || 0,
        pct: sub?.pct || 0,
        why: sub?.why || '',
        tier: sub?.tier || null,
        matchType: sub?.matchType || 'miss',
        reason: sub?.reason || '',
        judged: Boolean(sub?.judged),
        tries: sub?.tries || [],
        totalDepth: p.totalDepth
      };
    });
    submissions.sort((a, b) => b.depth - a.depth || b.totalDepth - a.totalDepth);

    base.reveal = {
      question: {
        id: currentQ.id,
        pack: currentQ.pack,
        prompt: currentQ.prompt,
        hint: currentQ.hint
      },
      submissions
    };
  }

  if (room.phase === 'finished') {
    base.history = room.history;
  }

  return base;
}

function broadcastRoom(room) {
  room.lastActiveAt = Date.now();
  for (const player of room.players.values()) {
    const payload = JSON.stringify(buildPublicRoomState(room, player.id));
    for (const res of player.clients) {
      try {
        res.write(`event: state\ndata: ${payload}\n\n`);
      } catch {
        player.clients.delete(res);
      }
    }
  }
}

/** Gives the room to someone who is here. With nobody here, the host stays the same. */
function passHost(room) {
  const next = [...room.players.values()].find((p) => p.id !== room.hostId && p.clients.size > 0);
  if (next) room.hostId = next.id;
  return Boolean(next);
}

/** If the host is gone and does not come back in time, someone else becomes host so the game can go on. */
function watchHost(room) {
  const hostIsHere = () => room.players.get(room.hostId)?.clients.size > 0;
  if (hostIsHere()) {
    clearTimeout(room.hostTimer);
    room.hostTimer = null;
    return;
  }
  if (room.hostTimer) return;
  room.hostTimer = setTimeout(() => {
    room.hostTimer = null;
    if (rooms.get(room.code) === room && !hostIsHere() && passHost(room)) broadcastRoom(room);
  }, hostGraceMs);
  room.hostTimer.unref?.();
}

function clearRoundTimer(room) {
  if (room.roundTimer) {
    clearTimeout(room.roundTimer);
    room.roundTimer = null;
  }
}

function resolveCurrentRound(room) {
  if (room.phase !== 'question') return;
  clearRoundTimer(room);
  // Don't cut off someone whose answer is with the referee
  if ([...room.attempts.values()].some((a) => a.judging)) {
    room.roundTimer = setTimeout(() => resolveCurrentRound(room), 250);
    return;
  }

  const currentQ = room.questions[room.roundIndex];
  const roundResults = [];

  for (const player of room.players.values()) {
    let sub = room.roundSubmissions.get(player.id);
    if (!sub) {
      // Time ran out: show the last thing they tried, and keep all tries for the host to overrule
      const tries = room.attempts.get(player.id)?.tries || [];
      const lastTry = tries[tries.length - 1];
      sub = {
        rawInput: lastTry?.rawInput || '',
        reason: lastTry?.reason || '',
        tries: tries.map((t) => t.rawInput),
        matched: false,
        canonical: null,
        depth: 0,
        pct: 0,
        tier: matchAnswer(currentQ, '').tier,
        matchType: 'miss'
      };
      room.roundSubmissions.set(player.id, sub);
    }
    player.totalDepth += sub.depth;
    roundResults.push({
      playerId: player.id,
      nickname: player.nickname,
      buddyId: player.buddyId,
      rawInput: sub.rawInput,
      matched: sub.matched,
      canonical: sub.canonical,
      depth: sub.depth,
      pct: sub.pct,
      why: sub.why || '',
      tier: sub.tier,
      matchType: sub.matchType,
      reason: sub.reason || '',
      judged: Boolean(sub.judged)
    });
  }

  room.history.push({
    roundIndex: room.roundIndex,
    question: {
      id: currentQ.id,
      pack: currentQ.pack,
      prompt: currentQ.prompt,
      hint: currentQ.hint
    },
    submissions: roundResults
  });

  room.phase = 'reveal';
  broadcastRoom(room);
}

function startRound(room, index) {
  clearRoundTimer(room);
  room.roundIndex = index;
  room.phase = 'question';
  const asked = room.questions[index].id;
  room.seen.set(asked, (room.seen.get(asked) || 0) + room.players.size);
  room.roundSubmissions = new Map();
  room.attempts = new Map();
  room.roundStartedAt = Date.now();
  room.roundEndsAt = room.roundStartedAt + room.config.timerSeconds * 1000;

  room.roundTimer = setTimeout(() => {
    resolveCurrentRound(room);
  }, room.config.timerSeconds * 1000 + 350);

  broadcastRoom(room);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  try {
    rel = decodeURIComponent(rel);
  } catch {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }

  const resolved = path.resolve(PUBLIC_DIR, `.${rel}`);
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(resolved, (err, stat) => {
    if (err || !stat.isFile()) {
      // Fallback to index.html for unknown non-asset paths
      if (!path.extname(resolved)) {
        const indexPath = path.join(PUBLIC_DIR, 'index.html');
        fs.readFile(indexPath, (err2, data) => {
          if (err2) {
            res.writeHead(404);
            res.end('Not found');
            return;
          }
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(data);
        });
        return;
      }
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    const headers = { 'Content-Type': mime, 'Cache-Control': 'no-cache' };
    const zip = /\.(js|css|html|json|svg)$/.test(ext) && /gzip/.test(req.headers['accept-encoding'] || '');
    if (zip) headers['Content-Encoding'] = 'gzip';
    res.writeHead(200, headers);
    const file = fs.createReadStream(resolved);
    if (zip) file.pipe(zlib.createGzip()).pipe(res);
    else file.pipe(res);
  });
}

// Cleanup inactive rooms every 10 minutes
const cleanupInterval = setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (now - room.lastActiveAt > 2 * 60 * 60 * 1000) {
      clearRoundTimer(room);
      rooms.delete(code);
    }
  }
}, 10 * 60 * 1000);
cleanupInterval.unref?.();

export function createServer(options = {}) {
  referee = options.referee || null;
  auth = options.auth || createAuth();
  judgeAllowed = options.limiter || createLimiter();
  boardAllowed = createLimiter({ perPlayer: 40, total: 400 });
  board = createBoard({ store: options.store || memoryStore(), getReferee: () => referee, judgeAllowed: (who) => judgeAllowed(who) });
  hostGraceMs = options.hostGraceMs ?? 10000;
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    // API routes
    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, mode: 'live', rooms: rooms.size, referee: Boolean(referee?.providers.length), owner: auth.isOwner(req), locked: !auth.allowed(req) });
    }

    if (pathname === '/api/login' && req.method === 'POST') {
      try {
        const result = auth.login(req, (await readJsonBody(req)).password);
        if (result.error) return sendJson(res, result.status, { error: result.error });
        res.setHeader('Set-Cookie', result.cookie);
        return sendJson(res, 200, { ok: true, owner: result.role === 'owner' });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (pathname.startsWith('/api/') && !auth.allowed(req)) {
      return sendJson(res, 401, { error: 'Enter the password first.' });
    }

    if ((pathname === '/api/judge' || pathname === '/api/overrule') && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const question = QUESTIONS.find((q) => q.id === body.questionId);
        const input = String(body.answer || '').trim().slice(0, 80);
        if (!question || !input) return sendJson(res, 400, { error: 'Unknown question or empty answer.' });
        if (pathname === '/api/overrule') {
          if (!auth.isOwner(req) || !referee) return sendJson(res, 403, { error: 'Only the owner can overrule.' });
          return sendJson(res, 200, { verdict: await referee.overrule(question, input, body.valid, true) });
        }
        const known = referee?.cached(question, input);
        if (!known && !judgeAllowed(auth.playerKey(req))) return sendJson(res, 429, { error: 'Too many rulings. Wait a minute.' });
        return sendJson(res, 200, { verdict: known || (referee ? await referee.judge(question, input) : null) });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (pathname === '/api/board' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const who = auth.playerKey(req);
        if (!boardAllowed(who)) return sendJson(res, 429, { error: 'Too many tries. Wait a minute.' });
        return sendJson(res, 200, await board({ ...body, nickname: sanitizeNickname(body.nickname) }, who));
      } catch (err) {
        if (!err.status) console.warn(`Leaderboard: ${err.message}`);
        return sendJson(res, err.status || 503, { error: err.status ? err.message : 'The database may be waking up.' });
      }
    }

    if (pathname === '/api/rooms' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req, JOIN_LIMIT);
        const code = generateRoomCode();
        const playerId = makeId(8);
        const config = clampConfig(body);
        const player = {
          id: playerId,
          nickname: sanitizeNickname(body.nickname),
          buddyId: String(body.buddyId || 'chibi-krill'),
          totalDepth: 0,
          clients: new Set()
        };
        const room = {
          code,
          hostId: playerId,
          phase: 'lobby',
          config,
          questions: [],
          roundIndex: 0,
          roundStartedAt: null,
          roundEndsAt: null,
          roundTimer: null,
          roundSubmissions: new Map(),
          history: [],
          seen: new Map(),
          players: new Map([[playerId, player]]),
          lastActiveAt: Date.now()
        };
        addSeen(room, body.seen);
        rooms.set(code, room);
        return sendJson(res, 201, {
          code,
          playerId,
          room: buildPublicRoomState(room, playerId)
        });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4,8})(?:\/([a-z-]+))?$/);
    if (roomMatch) {
      const code = roomMatch[1].toUpperCase();
      const action = roomMatch[2] || '';
      const room = rooms.get(code);
      if (!room) {
        return sendJson(res, 404, { error: 'Room not found. Double-check the 4-letter code!' });
      }

      if (action === 'exists' && req.method === 'GET') return sendJson(res, 200, { ok: true });

      if (action === 'stream' && req.method === 'GET') {
        const playerId = url.searchParams.get('playerId') || '';
        const player = room.players.get(playerId);
        if (!player) {
          return sendJson(res, 404, { error: 'Player not found in this room.' });
        }

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no' // hosts must pass live updates straight through
        });

        player.clients.add(res);
        room.lastActiveAt = Date.now();
        watchHost(room);
        broadcastRoom(room);

        const ping = setInterval(() => {
          try {
            res.write(': ping\n\n');
          } catch {
            clearInterval(ping);
          }
        }, 20000);

        req.on('close', () => {
          clearInterval(ping);
          player.clients.delete(res);
          watchHost(room);
          broadcastRoom(room);
        });
        return;
      }

      if (action === 'join' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req, JOIN_LIMIT);
          // Coming back after a refresh (resume) or a closed tab: same seat, same score, at any point in the game
          const back = room.players.get(body.playerId);
          if (back && (body.resume || back.clients.size === 0)) {
            return sendJson(res, 200, { code, playerId: back.id, room: buildPublicRoomState(room, back.id) });
          }
          if (body.resume) return sendJson(res, 404, { error: 'You are no longer in that room.' });
          if (room.phase !== 'lobby') {
            return sendJson(res, 409, { error: 'Dive already in progress! Wait for the host to start a rematch.' });
          }
          if (room.players.size >= 16) {
            return sendJson(res, 409, { error: 'This room is full (max 16 players).' });
          }
          const playerId = makeId(8);
          const player = {
            id: playerId,
            nickname: sanitizeNickname(body.nickname),
            buddyId: String(body.buddyId || 'shinobi-squid'),
            totalDepth: 0,
            clients: new Set()
          };
          room.players.set(playerId, player);
          addSeen(room, body.seen);
          broadcastRoom(room);
          return sendJson(res, 200, {
            code,
            playerId,
            room: buildPublicRoomState(room, playerId)
          });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (action === 'leave' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          const player = room.players.get(body.playerId);
          if (player) {
            for (const c of player.clients) {
              try { c.end(); } catch {}
            }
            room.players.delete(body.playerId);
            if (room.hostId === body.playerId && room.players.size > 0 && !passHost(room)) {
              room.hostId = room.players.keys().next().value;
            }
            if (room.players.size === 0) {
              clearRoundTimer(room);
              rooms.delete(code);
            } else {
              broadcastRoom(room);
            }
          }
          return sendJson(res, 200, { ok: true });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (action === 'config' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          if (body.playerId !== room.hostId) {
            return sendJson(res, 403, { error: 'Only the host can change dive settings.' });
          }
          if (room.phase !== 'lobby') {
            return sendJson(res, 409, { error: 'Cannot change settings mid-dive.' });
          }
          room.config = clampConfig({ ...room.config, ...body });
          broadcastRoom(room);
          return sendJson(res, 200, { ok: true, room: buildPublicRoomState(room, body.playerId) });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (action === 'start' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          if (body.playerId !== room.hostId) {
            return sendJson(res, 403, { error: 'Only the host can launch the dive.' });
          }
          const seed = `room-${code}-${Date.now()}-${Math.random()}`;
          // Questions nobody has had come first, then the ones the fewest people have had
          const seen = [...room.seen].sort((a, b) => a[1] - b[1]).map(([id]) => id);
          room.questions = getQuestionsForSeed(seed, room.config.pack, room.config.questionCount, QUESTIONS, seen);
          room.history = [];
          for (const p of room.players.values()) p.totalDepth = 0;
          startRound(room, 0);
          return sendJson(res, 200, { ok: true });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (action === 'answer' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          const player = room.players.get(body.playerId);
          if (!player) return sendJson(res, 404, { error: 'Player not in room.' });
          if (room.phase !== 'question') {
            return sendJson(res, 409, { error: 'Round is not accepting answers.' });
          }
          if (room.roundSubmissions.has(player.id)) {
            return sendJson(res, 200, {
              ok: true,
              submission: room.roundSubmissions.get(player.id)
            });
          }

          const currentQ = room.questions[room.roundIndex];
          const rawInput = String(body.answer || '').trim().slice(0, 80);
          const attempt = room.attempts.get(player.id) || { tries: [], judging: false };
          if (attempt.judging) return sendJson(res, 409, { error: 'The referee is still checking your answer.' });
          // The round can stay open a little longer while the referee finishes; no new answers then
          if (Date.now() > room.roundEndsAt + 350) return sendJson(res, 409, { error: 'Time is up.' });
          room.attempts.set(player.id, attempt);

          const norm = normalizeText(rawInput, true);
          const repeat = rawInput && attempt.tries.find((t) => t.norm === norm);
          if (repeat) return sendJson(res, 200, { ok: true, retry: true, repeat: true, reason: repeat.reason });

          const result = matchAnswer(currentQ, rawInput);
          let verdict = null;
          if (!result.matched && rawInput && referee) {
            attempt.judging = true;
            const attempts = room.attempts;
            broadcastRoom(room);
            try {
              verdict = referee.cached(currentQ, rawInput) || (judgeAllowed(auth.session(req)?.id || player.id) ? await referee.judge(currentQ, rawInput) : null);
            } finally {
              attempt.judging = false;
            }
            // The round may have been reset, or the player may have left, while we waited
            if (room.attempts !== attempts || room.phase !== 'question' || !room.players.has(player.id)) {
              return sendJson(res, 409, { error: 'That round is over.' });
            }
          }

          // Wrong answers never lock you in: keep trying until the clock runs out (an empty answer skips)
          const matched = result.matched || Boolean(verdict?.matched);
          if (!matched && rawInput) {
            attempt.tries.push({ norm, rawInput, reason: verdict?.reason || '' });
            if (attempt.tries.length > 40) attempt.tries.shift();
            broadcastRoom(room);
            return sendJson(res, 200, { ok: true, retry: true, checked: Boolean(verdict), reason: verdict?.reason || '' });
          }

          const from = verdict?.matched ? verdict : result;
          const submission = {
            rawInput,
            matched,
            canonical: verdict?.matched ? verdict.canonical : result.answer ? result.answer.canonical : null,
            depth: from.depth,
            pct: from.pct,
            why: from.why || '',
            tier: from.tier,
            matchType: verdict?.matched ? 'referee' : result.matchType,
            autoCorrected: Boolean(result.autoCorrected),
            reason: verdict?.reason || '',
            judged: Boolean(verdict),
            tries: attempt.tries.map((t) => t.rawInput)
          };
          room.roundSubmissions.set(player.id, submission);

          // Check if every player (or every connected player) has submitted
          const activePlayers = Array.from(room.players.values()).filter((p) => p.clients.size > 0);
          const checkList = activePlayers.length > 0 ? activePlayers : Array.from(room.players.values());
          const allSubmitted = checkList.every((p) => room.roundSubmissions.has(p.id));

          if (allSubmitted) {
            resolveCurrentRound(room);
          } else {
            broadcastRoom(room);
          }

          return sendJson(res, 200, { ok: true, submission });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (action === 'overrule' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          if (body.playerId !== room.hostId) return sendJson(res, 403, { error: 'Only the host can overrule.' });
          const target = room.players.get(body.targetId);
          const sub = target && room.roundSubmissions.get(target.id);
          // The host may accept any of a player's tries, or cancel an accepted answer
          const answer = String(body.answer || sub?.rawInput || '');
          const isTheirs = answer && (answer === sub?.rawInput || sub?.tries?.includes(answer));
          if (room.phase !== 'reveal' || !isTheirs || !referee) {
            return sendJson(res, 409, { error: 'Nothing to overrule.' });
          }
          const currentQ = room.questions[room.roundIndex];
          const wasMatched = sub.matched;
          const v = await referee.overrule(currentQ, answer, !wasMatched, auth.isOwner(req));
          // Saving takes a moment; stop if someone clicked twice or the game moved on
          if (room.phase !== 'reveal' || room.roundSubmissions.get(target.id) !== sub || sub.matched !== wasMatched) {
            return sendJson(res, 409, { error: 'That round changed. Try again.' });
          }
          target.totalDepth += v.depth - sub.depth;
          Object.assign(sub, { rawInput: answer, matched: v.matched, canonical: v.canonical, depth: v.depth, pct: v.pct, why: v.why || '', tier: v.tier, matchType: v.matched ? 'referee' : 'miss', reason: v.reason, judged: true });
          const row = room.history[room.history.length - 1]?.submissions.find((x) => x.playerId === target.id);
          if (row) Object.assign(row, sub);
          broadcastRoom(room);
          return sendJson(res, 200, { ok: true });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (action === 'next' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          if (body.playerId !== room.hostId) {
            return sendJson(res, 403, { error: 'Only the host can advance to the next depth.' });
          }
          if (room.phase !== 'reveal') {
            return sendJson(res, 409, { error: 'Not currently in reveal phase.' });
          }
          const nextIdx = room.roundIndex + 1;
          if (nextIdx >= room.questions.length) {
            room.phase = 'finished';
            broadcastRoom(room);
          } else {
            startRound(room, nextIdx);
          }
          return sendJson(res, 200, { ok: true });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (action === 'reset' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          if (body.playerId !== room.hostId) {
            return sendJson(res, 403, { error: 'Only the host can reset the room.' });
          }
          clearRoundTimer(room);
          room.phase = 'lobby';
          room.questions = [];
          room.roundIndex = 0;
          room.roundSubmissions = new Map();
          room.history = [];
          for (const p of room.players.values()) p.totalDepth = 0;
          broadcastRoom(room);
          return sendJson(res, 200, { ok: true });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      return sendJson(res, 404, { error: 'Unknown room endpoint.' });
    }

    serveStatic(req, res, pathname);
  });
}

// Start listening when executed directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  loadEnv(__dirname);
  const PORT = Number(process.env.PORT || 3000);
  const hosted = Boolean(process.env.RENDER);
  const { FRIEND_PASSWORD = '', OWNER_PASSWORD = '', SESSION_SECRET = '' } = process.env;

  const factsPath = path.join(__dirname, 'server', 'anilist-facts.json.gz');
  const store = await storeFromEnv(process.env, path.join(__dirname, 'data', 'ai-verdicts.json'));
  const server = createServer({
    store,
    auth: createAuth({ friendPassword: FRIEND_PASSWORD, ownerPassword: OWNER_PASSWORD, secret: SESSION_SECRET, hosted }),
    referee: createReferee({
      entities: fs.existsSync(factsPath) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(factsPath))) : null,
      providers: providersFromEnv(),
      store,
      dailyLimit: Number(process.env.LLM_DAILY_LIMIT) || 300
    })
  });

  if (hosted && !FRIEND_PASSWORD && !OWNER_PASSWORD) console.warn('  WARNING: set FRIEND_PASSWORD. The game stays locked until you do.');
  if (hosted && !SESSION_SECRET) console.warn('  WARNING: set SESSION_SECRET, or everyone is signed out at every restart.');
  if (hosted && store.name !== 'database') console.warn('  WARNING: set DATABASE_URL, or rulings and leaderboards are lost at every restart.');

  // A sleeping database must not stop the game from starting
  const loadRulings = async (tries = 5) => {
    try {
      console.log(`  Saved rulings: ${await referee.load()} (${store.name})`);
    } catch (err) {
      console.warn(`  Could not load saved rulings: ${err.message}`);
      if (tries > 1) setTimeout(() => loadRulings(tries - 1), 5000).unref();
    }
  };
  loadRulings();

  // Hosts send SIGTERM before replacing the server: let open requests finish
  process.on('SIGTERM', () => {
    for (const room of rooms.values()) for (const p of room.players.values()) for (const c of p.clients) c.end();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });

  server.listen(PORT, () => {
    console.log(`  Referee: ${referee.providers.map((p) => p.model).join(', ') || 'off (no API key found)'}`);
    console.log(`\n  🏯 Anillion server running at http://localhost:${PORT}\n`);
  });
}
