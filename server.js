import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { PACKS } from './public/js/data/questions.js';
import { matchAnswer, getQuestionsForSeed, getSurfaceAndAbyss } from './public/js/engine/matcher.js';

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
      lockedIn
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
    const { surfaceTraps, abyssalGems, allSorted } = getSurfaceAndAbyss(currentQ);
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
        tier: sub?.tier || null,
        matchType: sub?.matchType || 'miss',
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
      submissions,
      surfaceTraps,
      abyssalGems,
      allAnswers: allSorted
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

function clearRoundTimer(room) {
  if (room.roundTimer) {
    clearTimeout(room.roundTimer);
    room.roundTimer = null;
  }
}

function resolveCurrentRound(room) {
  if (room.phase !== 'question') return;
  clearRoundTimer(room);

  const currentQ = room.questions[room.roundIndex];
  const roundResults = [];

  for (const player of room.players.values()) {
    let sub = room.roundSubmissions.get(player.id);
    if (!sub) {
      sub = {
        rawInput: '',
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
      tier: sub.tier
    });
  }

  const { surfaceTraps, abyssalGems, allSorted } = getSurfaceAndAbyss(currentQ);
  room.history.push({
    roundIndex: room.roundIndex,
    question: {
      id: currentQ.id,
      pack: currentQ.pack,
      prompt: currentQ.prompt,
      hint: currentQ.hint
    },
    surfaceTraps,
    abyssalGems,
    allAnswers: allSorted,
    submissions: roundResults
  });

  room.phase = 'reveal';
  broadcastRoom(room);
}

function startRound(room, index) {
  clearRoundTimer(room);
  room.roundIndex = index;
  room.phase = 'question';
  room.roundSubmissions = new Map();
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
  if (!resolved.startsWith(PUBLIC_DIR)) {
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
    res.writeHead(200, { 'Content-Type': mime });
    fs.createReadStream(resolved).pipe(res);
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

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    // API routes
    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, mode: 'live', rooms: rooms.size });
    }

    if (pathname === '/api/rooms' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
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
          players: new Map([[playerId, player]]),
          lastActiveAt: Date.now()
        };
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

      if (action === 'stream' && req.method === 'GET') {
        const playerId = url.searchParams.get('playerId') || '';
        const player = room.players.get(playerId);
        if (!player) {
          return sendJson(res, 404, { error: 'Player not found in this room.' });
        }

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive'
        });

        player.clients.add(res);
        room.lastActiveAt = Date.now();
        res.write(`event: state\ndata: ${JSON.stringify(buildPublicRoomState(room, playerId))}\n\n`);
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
          broadcastRoom(room);
        });
        return;
      }

      if (action === 'join' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          if (room.phase !== 'lobby') {
            return sendJson(res, 409, { error: 'Dive already in progress! Wait for the host to start a rematch.' });
          }
          if (room.players.size >= 16) {
            return sendJson(res, 409, { error: 'This submarine is full (max 16 divers).' });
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
            if (room.hostId === body.playerId && room.players.size > 0) {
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
          room.questions = getQuestionsForSeed(seed, room.config.pack, room.config.questionCount);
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
          const rawInput = String(body.answer || '').trim().slice(0, 100);
          const result = matchAnswer(currentQ, rawInput);
          const submission = {
            rawInput,
            matched: result.matched,
            canonical: result.answer ? result.answer.canonical : null,
            depth: result.depth,
            pct: result.pct,
            tier: result.tier,
            matchType: result.matchType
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
  const PORT = Number(process.env.PORT || 3000);
  const server = createServer();
  server.listen(PORT, () => {
    console.log(`\n  🌊 Anikrillion server diving at http://localhost:${PORT}\n`);
  });
}
