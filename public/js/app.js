import { PACKS, QUESTIONS } from './data/questions.js';
import { DIVE_BUDDIES, TIERS, getTierForDepth, getZoneForTotalDepth, getOverallRank } from './data/buddies.js';
import {
  matchAnswer,
  getTodayDateStr,
  getArchiveDates,
  getDiveNumber,
  getDailyQuestions,
  getQuestionsForSeed,
  getSurfaceAndAbyss,
  encodeChallenge,
  decodeChallenge
} from './engine/matcher.js';
import { sound } from './engine/audio.js';
import { loadSave, writeSave, recordDiveCompletion } from './engine/storage.js';
import { initOceanCanvas } from './ui/particles.js';

const mainView = document.getElementById('main-view');
const modalBackdrop = document.getElementById('modal-backdrop');
const modalCard = document.getElementById('modal-card');
const toastContainer = document.getElementById('toast-container');

const oceanCanvas = initOceanCanvas(document.getElementById('ocean-canvas'));

const state = {
  save: loadSave(),
  liveServerAvailable: false,
  view: 'home', // 'home' | 'dive' | 'catch' | 'room' | 'archive'
  // Solo / Challenge dive state
  solo: null,
  timerInterval: null,
  // Live multiplayer room state
  room: null, // { code, playerId, data, eventSource }
  roomTimerInterval: null,
  lastTickSec: null
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getBuddy(id) {
  return DIVE_BUDDIES.find((b) => b.id === id) || DIVE_BUDDIES[0];
}

function showToast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  toastContainer.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3200);
}

function updateOceanTheme(totalDepth = 0, questionCount = 7) {
  const zone = getZoneForTotalDepth(totalDepth, questionCount);
  document.documentElement.style.setProperty('--ocean-top', zone.skyTop);
  document.documentElement.style.setProperty('--ocean-bottom', zone.skyBottom);
  document.documentElement.style.setProperty('--zone-accent', zone.accent);
  oceanCanvas.setDepth(totalDepth, questionCount * 1000);
}

function syncHeader() {
  state.save = loadSave();
  const buddy = getBuddy(state.save.selectedBuddyId);
  document.getElementById('streak-val').textContent = state.save.streak;
  document.getElementById('header-buddy-emoji').textContent = buddy.emoji;
  document.getElementById('header-nickname').textContent = state.save.nickname;
  document.getElementById('sound-btn').textContent = state.save.muted ? '🔇' : '🔊';
  sound.setMuted(state.save.muted);
}

function clearTimers() {
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
  if (state.roomTimerInterval) {
    clearInterval(state.roomTimerInterval);
    state.roomTimerInterval = null;
  }
  state.lastTickSec = null;
}

function leaveRoomConnection() {
  if (state.room?.eventSource) {
    state.room.eventSource.close();
  }
  if (state.room?.code && state.room?.playerId) {
    fetch(`/api/rooms/${state.room.code}/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: state.room.playerId })
    }).catch(() => {});
  }
  state.room = null;
}

async function copyText(text, successMsg = 'Copied to clipboard!') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    showToast('Copy failed — select and copy manually.');
  }
}

// =========================================================
// MODALS (HOW TO PLAY & BUDDIES / PROFILE)
// =========================================================
function closeModal() {
  modalBackdrop.classList.add('hidden');
  modalCard.innerHTML = '';
}

function openHelpModal() {
  modalCard.innerHTML = `
    <div class="section-head">
      <h2 class="section-title">🫧 How to Play Anikrillion</h2>
      <button class="btn btn-ghost btn-sm" id="close-modal-btn" type="button">Close</button>
    </div>
    <p class="muted-text">
      Inspired by <strong>Krillion</strong>, Anikrillion flips anime trivia upside down:
      <strong>the rarer your correct answer, the deeper your diver plunges!</strong>
    </p>
    <div class="mini-panel">
      <div class="mini-panel-title">The Rules</div>
      <ul style="padding-left: 18px; display: grid; gap: 8px; line-height: 1.45;">
        <li>Each dive has <strong>7 open-ended anime prompts</strong> with a <strong>30-second</strong> timer — no multiple choice!</li>
        <li><strong>Avoid Surface Traps:</strong> Typing the first obvious answer everyone picks (like <em>Naruto</em> or <em>Gojo</em>) keeps you shallow (50m–220m).</li>
        <li><strong>Hunt Deep Cuts:</strong> Niche, obscure, but valid answers sink up to <strong>1,000m</strong> per question (<strong>7,000m</strong> max!).</li>
        <li><strong>English, Romaji & Minor Typos Count:</strong> Both <em>Attack on Titan</em> and <em>Shingeki no Kyojin</em> (or <em>AoT</em>) are accepted.</li>
        <li><strong>Play With Friends:</strong> Host a <strong>Live Party Room</strong> to dive simultaneously, or send a <strong>Friend Challenge Link</strong> after any solo dive!</li>
      </ul>
    </div>
    <div class="mini-panel">
      <div class="mini-panel-title">Depth Tiers</div>
      <div style="display: grid; gap: 6px;">
        ${TIERS.map(
          (t) => `
          <div class="mini-row">
            <span>${t.emoji} <strong style="color:${t.color}">${escapeHtml(t.name)}</strong> (${escapeHtml(t.subtitle)})</span>
            <span class="mono">${t.min === 0 ? '0m' : `${t.min}–${t.max}m`}</span>
          </div>`
        ).join('')}
      </div>
    </div>
  `;
  modalBackdrop.classList.remove('hidden');
  document.getElementById('close-modal-btn').onclick = closeModal;
}

function openBuddiesModal() {
  const save = loadSave();
  modalCard.innerHTML = `
    <div class="section-head">
      <h2 class="section-title">🦐 Diver Profile & Buddies</h2>
      <button class="btn btn-ghost btn-sm" id="close-modal-btn" type="button">Done</button>
    </div>
    <div>
      <label class="field-label" for="profile-nick-input">Your Diver Nickname (used in Friend Rooms & Challenges)</label>
      <div class="join-row">
        <input id="profile-nick-input" class="input" maxlength="18" value="${escapeHtml(save.nickname)}" />
        <button id="save-nick-btn" class="btn btn-primary btn-sm" type="button">Save</button>
      </div>
    </div>
    <div class="compare-cols">
      <div class="mini-panel">
        <div class="mini-panel-title">Best 7-Q Dive</div>
        <div class="mono" style="font-size:1.3rem;font-weight:800;color:#7dd3fc;">${save.bestDepth.toLocaleString()}m</div>
      </div>
      <div class="mini-panel">
        <div class="mini-panel-title">Anikrillion Hits (900m+)</div>
        <div class="mono" style="font-size:1.3rem;font-weight:800;color:#f472b6;">${save.krillionHits} 👑</div>
      </div>
    </div>
    <div>
      <div class="field-label">Select Your Dive Buddy (${save.unlockedBuddies.length}/${DIVE_BUDDIES.length} Unlocked)</div>
      <div class="buddy-grid">
        ${DIVE_BUDDIES.map((b) => {
          const unlocked = save.unlockedBuddies.includes(b.id);
          const selected = save.selectedBuddyId === b.id;
          return `
            <button type="button" class="buddy-tile ${selected ? 'selected' : ''} ${unlocked ? '' : 'locked'}"
              data-buddy-id="${b.id}" ${unlocked ? '' : 'disabled'}>
              <span style="font-size:2rem;">${unlocked ? b.emoji : '🔒'}</span>
              <strong style="font-size:0.9rem;">${escapeHtml(b.name)}</strong>
              <span style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(unlocked ? b.title : b.unlockHint)}</span>
            </button>
          `;
        }).join('')}
      </div>
    </div>
  `;
  modalBackdrop.classList.remove('hidden');
  document.getElementById('close-modal-btn').onclick = closeModal;

  document.getElementById('save-nick-btn').onclick = () => {
    const val = document.getElementById('profile-nick-input').value.trim().slice(0, 18) || 'OtakuDiver';
    const next = loadSave();
    next.nickname = val;
    writeSave(next);
    syncHeader();
    showToast(`Saved nickname: ${val}`);
  };

  modalCard.querySelectorAll('.buddy-tile[data-buddy-id]').forEach((btn) => {
    btn.onclick = () => {
      const id = btn.getAttribute('data-buddy-id');
      const next = loadSave();
      if (!next.unlockedBuddies.includes(id)) return;
      next.selectedBuddyId = id;
      writeSave(next);
      syncHeader();
      sound.playBubble();
      openBuddiesModal();
    };
  });
}

// =========================================================
// HOME / DIVE DECK
// =========================================================
function renderHome(prefillRoomCode = '') {
  clearTimers();
  state.view = 'home';
  state.solo = null;
  updateOceanTheme(0, 7);

  const today = getTodayDateStr();
  const diveNum = getDiveNumber(today);
  const save = loadSave();
  const dailyDone = Boolean(save.dailyRecords[today]);

  mainView.innerHTML = `
    <section class="hero-grid">
      <div class="card hero-card">
        <div>
          <div class="hero-eyebrow">🌊 Daily Anime Dive #${diveNum} &bull; ${today}</div>
          <h1 class="hero-title">Sink deeper with <span class="hl">rarer anime picks</span>.</h1>
          <p class="hero-desc" style="margin-top:10px;">
            7 open-ended anime questions. 30 seconds each. Mainstream answers stay at the surface — deep-cut otaku knowledge plunges straight into the abyss.
          </p>
        </div>

        <div class="tier-strip">
          ${TIERS.slice(1).map((t) => `
            <span class="tier-chip" style="background:${t.bg}; color:${t.color}; border-color:${t.color}44;">
              ${t.emoji} ${escapeHtml(t.name)}
            </span>
          `).join('')}
        </div>

        <div class="hero-actions">
          ${
            dailyDone
              ? `<button id="view-daily-btn" class="btn btn-primary" type="button">📊 View Today's Catch (${save.dailyRecords[today].totalDepth.toLocaleString()}m)</button>`
              : `<button id="play-daily-btn" class="btn btn-primary" type="button">🤿 Dive Today's Daily (#${diveNum})</button>`
          }
          <button id="play-unlimited-btn" class="btn btn-ghost" type="button">♾️ Unlimited Dive</button>
        </div>
      </div>

      <div class="card friends-card">
        <div>
          <div class="section-head">
            <h2 class="section-title">👥 Play With Friends</h2>
            <span class="status-badge ${state.liveServerAvailable ? '' : 'offline'}">
              ${state.liveServerAvailable ? '● Live Rooms Ready' : 'Static Mode'}
            </span>
          </div>
          <p class="muted-text" style="margin-top:8px; font-size:0.92rem; line-height:1.45;">
            ${
              state.liveServerAvailable
                ? 'Launch a real-time submarine lobby! Friends join with a 4-letter code and plunge through the exact same prompts together.'
                : 'Start the Node server (<code>npm start</code>) for live rooms, or play any solo dive and send a <strong>Challenge Friend Link</strong>!'
            }
          </p>
        </div>

        <div style="display:grid; gap:10px;">
          <button id="host-room-btn" class="btn btn-pink" type="button" ${state.liveServerAvailable ? '' : 'disabled'}>
            🚀 Create Live Party Room
          </button>
          <form id="join-room-form" class="join-row">
            <input id="join-code-input" class="input code-input" maxlength="6" placeholder="CODE"
              value="${escapeHtml(prefillRoomCode)}" ${state.liveServerAvailable ? '' : 'disabled'} />
            <button class="btn btn-ghost" type="submit" style="flex:1;" ${state.liveServerAvailable ? '' : 'disabled'}>
              Join Room
            </button>
          </form>
        </div>
      </div>
    </section>

    <section class="modes-grid">
      <button id="mode-unlimited" class="mode-tile" type="button">
        <span class="mode-icon">♾️</span>
        <span class="mode-name">Unlimited Practice</span>
        <span class="mode-desc">Fresh randomized 7-question anime dives from all ${QUESTIONS.length} prompts, plus shareable Friend Duel links.</span>
      </button>

      <button id="mode-archive" class="mode-tile" type="button">
        <span class="mode-icon">📅</span>
        <span class="mode-name">Daily Archive</span>
        <span class="mode-desc">Missed a day? Replay the last 14 Daily Anime Dives and track your depths.</span>
      </button>

      <button id="mode-buddies" class="mode-tile" type="button">
        <span class="mode-icon">🐚</span>
        <span class="mode-name">Dive Buddies (${save.unlockedBuddies.length}/${DIVE_BUDDIES.length})</span>
        <span class="mode-desc">Collect anime ocean buddies by hitting Deep Cuts, streaks, and multiplayer dives.</span>
      </button>
    </section>

    <section class="card">
      <div class="section-head">
        <h2 class="section-title">🎯 Themed Anime Packs</h2>
        <span class="muted-text" style="font-size:0.85rem;">${QUESTIONS.length} curated prompts &bull; 30s per round</span>
      </div>
      <div class="packs-grid">
        ${Object.values(PACKS)
          .filter((p) => p.id !== 'all')
          .map((p) => {
            const qCount = QUESTIONS.filter((q) => q.pack === p.id).length;
            return `
              <button class="pack-card" type="button" data-pack="${p.id}">
                <div style="font-size:1.5rem;">${p.icon}</div>
                <strong style="font-size:1rem;">${escapeHtml(p.name)}</strong>
                <span class="muted-text" style="font-size:0.82rem; line-height:1.35;">${escapeHtml(p.description)}</span>
                <div class="pack-meta">
                  <span>${qCount} prompts</span>
                  <span style="color:${p.accent}; font-weight:700;">Dive &rarr;</span>
                </div>
              </button>
            `;
          })
          .join('')}
      </div>
    </section>
  `;

  if (dailyDone) {
    document.getElementById('view-daily-btn').onclick = () => openStoredDailyCatch(today);
  } else {
    document.getElementById('play-daily-btn').onclick = () => startSoloDive({ mode: 'daily', dateStr: today });
  }

  document.getElementById('play-unlimited-btn').onclick = () =>
    startSoloDive({ mode: 'unlimited', pack: 'all', seed: `unl-${Date.now()}-${Math.random()}` });
  document.getElementById('mode-unlimited').onclick = () =>
    startSoloDive({ mode: 'unlimited', pack: 'all', seed: `unl-${Date.now()}-${Math.random()}` });
  document.getElementById('mode-archive').onclick = renderArchive;
  document.getElementById('mode-buddies').onclick = openBuddiesModal;

  mainView.querySelectorAll('.pack-card[data-pack]').forEach((btn) => {
    btn.onclick = () => {
      const pack = btn.getAttribute('data-pack');
      startSoloDive({ mode: 'pack', pack, seed: `pack-${pack}-${Date.now()}-${Math.random()}` });
    };
  });

  if (state.liveServerAvailable) {
    document.getElementById('host-room-btn').onclick = createLiveRoom;
    document.getElementById('join-room-form').onsubmit = (e) => {
      e.preventDefault();
      const code = document.getElementById('join-code-input').value.trim().toUpperCase();
      if (code.length < 4) {
        showToast('Enter a 4-letter room code!');
        return;
      }
      joinLiveRoom(code);
    };
  }
}

function renderArchive() {
  state.view = 'archive';
  const dates = getArchiveDates(14);
  const save = loadSave();

  mainView.innerHTML = `
    <div class="card">
      <div class="section-head" style="margin-bottom:16px;">
        <div>
          <h2 class="section-title">📅 Daily Dive Archive</h2>
          <p class="muted-text" style="font-size:0.9rem;margin-top:4px;">Replay any of the past 14 daily anime dives.</p>
        </div>
        <button id="back-home-btn" class="btn btn-ghost btn-sm" type="button">&larr; Back</button>
      </div>
      <div class="packs-grid">
        ${dates
          .map((dt) => {
            const num = getDiveNumber(dt);
            const rec = save.dailyRecords[dt];
            return `
              <button class="pack-card" type="button" data-archive-date="${dt}">
                <div class="section-head">
                  <span class="mono" style="font-weight:700;color:#7dd3fc;">#${num}</span>
                  <span style="font-size:0.78rem;color:var(--text-muted);">${dt}</span>
                </div>
                <strong style="margin-top:4px;">${rec ? `${rec.totalDepth.toLocaleString()}m` : 'Unplayed Dive'}</strong>
                <span class="muted-text" style="font-size:0.8rem;">
                  ${rec ? 'Completed — View Catch' : '7 Anime Prompts &bull; Dive now'}
                </span>
              </button>
            `;
          })
          .join('')}
      </div>
    </div>
  `;

  document.getElementById('back-home-btn').onclick = () => renderHome();
  mainView.querySelectorAll('[data-archive-date]').forEach((btn) => {
    btn.onclick = () => {
      const dt = btn.getAttribute('data-archive-date');
      if (save.dailyRecords[dt]) {
        openStoredDailyCatch(dt);
      } else {
        startSoloDive({ mode: 'daily', dateStr: dt });
      }
    };
  });
}

function openStoredDailyCatch(dateStr) {
  const save = loadSave();
  const rec = save.dailyRecords[dateStr];
  if (!rec) return;
  const questions = getDailyQuestions(dateStr, 7);
  const results = questions.map((q, idx) => {
    const r = rec.results[idx] || {};
    return {
      question: q,
      questionId: q.id,
      rawInput: r.rawInput || '',
      matched: Boolean(r.matched),
      canonical: r.canonical || null,
      depth: r.depth || 0,
      pct: r.pct || 0,
      tier: getTierForDepth(r.depth || 0)
    };
  });

  state.solo = {
    mode: 'daily',
    dateStr,
    pack: 'all',
    seed: `anikrillion-daily-${dateStr}`,
    questions,
    results,
    totalDepth: rec.totalDepth,
    newlyUnlocked: []
  };
  renderCatchScreen();
}

// =========================================================
// SOLO & CHALLENGE DIVE GAMEPLAY
// =========================================================
function startSoloDive({ mode, dateStr = null, pack = 'all', seed = null, challengeData = null }) {
  clearTimers();
  const effectiveSeed =
    challengeData?.seed || (mode === 'daily' ? `anikrillion-daily-${dateStr}` : seed || `unl-${Date.now()}`);
  const effectivePack = challengeData?.pack || pack || 'all';
  const count = challengeData?.count || 7;
  const timerSeconds = challengeData?.timerSeconds || 30;

  const questions =
    mode === 'daily'
      ? getDailyQuestions(dateStr, count)
      : getQuestionsForSeed(effectiveSeed, effectivePack, count);

  state.solo = {
    mode,
    dateStr,
    pack: effectivePack,
    seed: effectiveSeed,
    timerSeconds,
    questions,
    index: 0,
    totalDepth: 0,
    results: [],
    currentResult: null,
    challengeData,
    newlyUnlocked: []
  };
  state.view = 'dive';
  renderSoloQuestion();
}

function renderDepthGaugeHtml(totalDepth, questionCount, results = [], buddyEmoji = '🦐') {
  const maxDepth = questionCount * 1000;
  const pct = Math.max(4, Math.min(94, 4 + (totalDepth / maxDepth) * 90));
  const zone = getZoneForTotalDepth(totalDepth, questionCount);

  return `
    <aside class="card depth-gauge-card">
      <div>
        <div class="zone-label">CURRENT DEPTH</div>
        <div class="depth-total">${totalDepth.toLocaleString()}m</div>
        <div class="zone-label" style="color:${zone.accent}; font-weight:600; margin-top:2px;">${escapeHtml(zone.name)}</div>
      </div>

      <div class="trench-track">
        <div class="trench-markers">
          <div class="trench-line">0m Surface</div>
          <div class="trench-line">${Math.round(maxDepth * 0.25).toLocaleString()}m</div>
          <div class="trench-line">${Math.round(maxDepth * 0.5).toLocaleString()}m</div>
          <div class="trench-line">${Math.round(maxDepth * 0.75).toLocaleString()}m</div>
          <div class="trench-line">${maxDepth.toLocaleString()}m Abyss</div>
        </div>
        <div class="diver-avatar" style="top:${pct}%;">
          <div class="diver-bubble" style="border-color:${zone.accent};">${buddyEmoji}</div>
        </div>
      </div>

      <div class="progress-dots">
        ${Array.from({ length: questionCount }, (_, i) => {
          const r = results[i];
          const bg = r ? r.tier.color : 'rgba(255,255,255,0.12)';
          return `<span class="p-dot" style="background:${bg};"></span>`;
        }).join('')}
      </div>
    </aside>
  `;
}

function renderSoloQuestion() {
  clearTimers();
  const s = state.solo;
  const q = s.questions[s.index];
  const packInfo = PACKS[q.pack] || PACKS.all;
  const buddy = getBuddy(state.save.selectedBuddyId);
  updateOceanTheme(s.totalDepth, s.questions.length);

  const duelPill = s.challengeData
    ? `<span class="badge" style="border-color:#f472b666;color:#f9a8d4;">⚔️ Duel vs ${escapeHtml(s.challengeData.challenger)}</span>`
    : '';

  mainView.innerHTML = `
    <div class="dive-layout">
      ${renderDepthGaugeHtml(s.totalDepth, s.questions.length, s.results, buddy.emoji)}

      <section class="card prompt-card">
        <div class="prompt-header">
          <div class="round-badges">
            <span class="badge">Question ${s.index + 1} / ${s.questions.length}</span>
            <span class="badge" style="color:${packInfo.accent};">${packInfo.icon} ${escapeHtml(packInfo.name)}</span>
            ${duelPill}
          </div>

          <div class="timer-ring-wrap">
            <svg width="62" height="62" viewBox="0 0 62 62">
              <circle cx="31" cy="31" r="26" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="5"></circle>
              <circle id="timer-arc" cx="31" cy="31" r="26" fill="none" stroke="#38bdf8" stroke-width="5"
                stroke-linecap="round" stroke-dasharray="163.36" stroke-dashoffset="0"></circle>
            </svg>
            <span id="timer-text" class="timer-text">${s.timerSeconds}</span>
          </div>
        </div>

        <div>
          <h2 class="prompt-question">${escapeHtml(q.prompt)}</h2>
          <p class="prompt-hint">${escapeHtml(q.hint)}</p>
        </div>

        <div id="stage-body">
          <form id="answer-form" class="answer-form">
            <input id="answer-input" class="input answer-input" autocomplete="off" autofocus
              placeholder="Type your anime answer (the rarer, the deeper)..." maxlength="80" />
            <button class="btn btn-primary" type="submit">Dive! 🤿</button>
          </form>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-top:10px;">
            <span class="muted-text" style="font-size:0.82rem;">Press Enter to submit. English, Romaji, and common abbreviations work!</span>
            <button id="skip-btn" class="btn btn-ghost btn-sm" type="button">Skip (0m)</button>
          </div>
        </div>
      </section>
    </div>
  `;

  const inputEl = document.getElementById('answer-input');
  inputEl.focus();

  const startMs = Date.now();
  const totalMs = s.timerSeconds * 1000;
  const circumference = 2 * Math.PI * 26;
  const arcEl = document.getElementById('timer-arc');
  const timerTextEl = document.getElementById('timer-text');

  state.timerInterval = setInterval(() => {
    const elapsed = Date.now() - startMs;
    const remMs = Math.max(0, totalMs - elapsed);
    const remSec = Math.ceil(remMs / 1000);
    const ratio = remMs / totalMs;

    if (arcEl) {
      arcEl.style.strokeDashoffset = String(circumference * (1 - ratio));
      arcEl.style.stroke = remSec <= 7 ? '#fb7185' : '#38bdf8';
    }
    if (timerTextEl) {
      timerTextEl.textContent = String(remSec);
      timerTextEl.classList.toggle('timer-urgent', remSec <= 7);
    }

    if (remSec !== state.lastTickSec && remSec <= 7 && remSec > 0) {
      state.lastTickSec = remSec;
      sound.playTick(true);
    }

    if (remMs <= 0) {
      submitSoloAnswer(inputEl.value, true);
    }
  }, 100);

  document.getElementById('answer-form').onsubmit = (e) => {
    e.preventDefault();
    submitSoloAnswer(inputEl.value, false);
  };
  document.getElementById('skip-btn').onclick = () => submitSoloAnswer('', true);
}

function submitSoloAnswer(rawInput, isTimeoutOrSkip) {
  const s = state.solo;
  if (!s || s.currentResult) return;
  clearTimers();

  const q = s.questions[s.index];
  const trimmed = String(rawInput || '').trim();
  const res = isTimeoutOrSkip && !trimmed ? matchAnswer(q, '') : matchAnswer(q, trimmed);

  const entry = {
    question: q,
    questionId: q.id,
    rawInput: trimmed,
    matched: res.matched,
    canonical: res.answer ? res.answer.canonical : null,
    depth: res.depth,
    pct: res.pct,
    tier: res.tier,
    matchType: res.matchType
  };

  s.currentResult = entry;
  s.results.push(entry);
  s.totalDepth += entry.depth;

  sound.playDepthResult(entry.depth);
  updateOceanTheme(s.totalDepth, s.questions.length);

  // Update depth gauge live
  const buddy = getBuddy(state.save.selectedBuddyId);
  const layout = mainView.querySelector('.dive-layout');
  if (layout) {
    const temp = document.createElement('div');
    temp.innerHTML = renderDepthGaugeHtml(s.totalDepth, s.questions.length, s.results, buddy.emoji);
    layout.replaceChild(temp.firstElementChild, layout.firstElementChild);
  }

  const stageBody = document.getElementById('stage-body');
  const t = entry.tier;
  const isLast = s.index + 1 >= s.questions.length;

  stageBody.innerHTML = `
    <div class="splash-box" style="background:${t.bg}; border-color:${t.color}66;">
      <div class="splash-top">
        <div>
          <div style="font-size:0.85rem; color:${t.color}; font-weight:700; text-transform:uppercase; letter-spacing:0.06em;">
            ${t.emoji} ${escapeHtml(t.name)} &bull; ${escapeHtml(t.subtitle)}
          </div>
          <div style="font-size:1.25rem; font-weight:800; margin-top:4px;">
            ${
              entry.matched
                ? `${escapeHtml(entry.canonical)}`
                : trimmed
                  ? `"${escapeHtml(trimmed)}" didn't match an accepted answer`
                  : 'Time expired — stayed on the boat!'
            }
          </div>
        </div>
        <div class="splash-depth" style="color:${t.color};">+${entry.depth}m</div>
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <span class="muted-text" style="font-size:0.86rem;">
          ${
            entry.matched
              ? `Guessed by ~${entry.pct}% of divers${entry.matchType === 'fuzzy' ? ' (fuzzy typo match!)' : ''}`
              : `Top Surface Answer: ${escapeHtml(getSurfaceAndAbyss(q).surfaceTraps[0]?.canonical || '')}`
          }
        </span>
        <button id="next-q-btn" class="btn btn-primary" type="button">
          ${isLast ? 'Reveal The Catch! 🎣' : 'Dive Deeper &rarr;'}
        </button>
      </div>
    </div>
  `;

  const nextBtn = document.getElementById('next-q-btn');
  nextBtn.focus();
  nextBtn.onclick = () => {
    if (isLast) {
      const { newlyUnlocked } = recordDiveCompletion({
        mode: s.mode,
        dateStr: s.dateStr,
        results: s.results,
        totalDepth: s.totalDepth,
        questionCount: s.questions.length,
        isMultiplayer: Boolean(s.challengeData)
      });
      s.newlyUnlocked = newlyUnlocked;
      syncHeader();
      renderCatchScreen();
    } else {
      s.index += 1;
      s.currentResult = null;
      renderSoloQuestion();
    }
  };
}

// =========================================================
// THE CATCH (POST-DIVE BREAKDOWN + SHARE + FRIEND DUEL)
// =========================================================
function buildShareSummaryText(s) {
  const title =
    s.mode === 'daily'
      ? `🌊 Anikrillion Daily #${getDiveNumber(s.dateStr)} (${s.dateStr})`
      : `🌊 Anikrillion Dive (${PACKS[s.pack]?.name || 'Mix'})`;
  const grid = s.results.map((r) => r.tier.gridEmoji).join('');
  const max = s.questions.length * 1000;
  return `${title}\nDepth: ${s.totalDepth.toLocaleString()}m / ${max.toLocaleString()}m\n${grid}`;
}

function buildChallengeUrl(s) {
  const save = loadSave();
  const token = encodeChallenge({
    challenger: save.nickname,
    buddyId: save.selectedBuddyId,
    seed: s.seed,
    pack: s.pack,
    count: s.questions.length,
    timerSeconds: s.timerSeconds || 30,
    totalDepth: s.totalDepth,
    results: s.results.map((r) => ({
      canonical: r.canonical || r.rawInput || '—',
      depth: r.depth
    }))
  });
  const url = new URL(window.location.href);
  url.search = `?challenge=${token}`;
  return url.toString();
}

function renderCatchScreen() {
  clearTimers();
  state.view = 'catch';
  const s = state.solo;
  const maxDepth = s.questions.length * 1000;
  const rank = getOverallRank(s.totalDepth, s.questions.length);
  updateOceanTheme(s.totalDepth, s.questions.length);

  let duelHtml = '';
  if (s.challengeData) {
    const opp = s.challengeData;
    const diff = s.totalDepth - opp.totalDepth;
    const verdict =
      diff > 0
        ? `🏆 You dove ${diff.toLocaleString()}m deeper than ${escapeHtml(opp.challenger)}!`
        : diff < 0
          ? `🌊 ${escapeHtml(opp.challenger)} beat you by ${Math.abs(diff).toLocaleString()}m!`
          : `🤝 Dead tie at ${s.totalDepth.toLocaleString()}m!`;
    duelHtml = `
      <div class="card duel-banner">
        <div class="catch-hero">
          <div>
            <div class="hero-eyebrow">⚔️ Friend Challenge Duel</div>
            <h2 style="font-size:1.35rem; margin-top:8px;">${verdict}</h2>
          </div>
          <div style="display:flex; gap:18px; align-items:center;">
            <div style="text-align:center;">
              <div class="muted-text" style="font-size:0.8rem;">You</div>
              <div class="mono" style="font-size:1.35rem; font-weight:800; color:#7dd3fc;">${s.totalDepth.toLocaleString()}m</div>
            </div>
            <div class="muted-text">vs</div>
            <div style="text-align:center;">
              <div class="muted-text" style="font-size:0.8rem;">${escapeHtml(opp.challenger)}</div>
              <div class="mono" style="font-size:1.35rem; font-weight:800; color:#f472b6;">${Number(opp.totalDepth).toLocaleString()}m</div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  const unlockedBanner =
    s.newlyUnlocked && s.newlyUnlocked.length > 0
      ? `
      <div class="card" style="border-color: rgba(251, 191, 36, 0.5); background: rgba(251, 191, 36, 0.1);">
        <strong>🎉 New Dive ${s.newlyUnlocked.length === 1 ? 'Buddy' : 'Buddies'} Unlocked!</strong>
        <div style="display:flex; gap:12px; flex-wrap:wrap; margin-top:8px;">
          ${s.newlyUnlocked
            .map((b) => `<span class="badge">${b.emoji} ${escapeHtml(b.name)} — ${escapeHtml(b.title)}</span>`)
            .join('')}
        </div>
      </div>
    `
      : '';

  mainView.innerHTML = `
    ${duelHtml}
    ${unlockedBanner}

    <section class="card">
      <div class="catch-hero">
        <div>
          <div class="badge" style="color:${rank.color}; border-color:${rank.color}55;">
            ${rank.badge} ${escapeHtml(rank.title)}
          </div>
          <div class="catch-score" style="margin-top:8px;">${s.totalDepth.toLocaleString()}m <span style="font-size:1.1rem; color:var(--text-muted);">/ ${maxDepth.toLocaleString()}m</span></div>
          <p class="muted-text" style="font-size:0.9rem; margin-top:4px;">
            ${s.mode === 'daily' ? `Daily Dive #${getDiveNumber(s.dateStr)} (${s.dateStr})` : `${PACKS[s.pack]?.name || 'Anime Mix'} Dive`}
          </p>
        </div>

        <div class="hero-actions">
          <button id="share-score-btn" class="btn btn-primary" type="button">📋 Share Result</button>
          <button id="challenge-friend-btn" class="btn btn-pink" type="button">⚔️ Challenge a Friend</button>
          <button id="play-again-btn" class="btn btn-ghost" type="button">🔄 New Dive</button>
          <button id="catch-home-btn" class="btn btn-ghost" type="button">🏠 Deck</button>
        </div>
      </div>
    </section>

    <section class="card" style="display:grid; gap:14px;">
      <div class="section-head">
        <h2 class="section-title">🎣 The Catch — Round Breakdown</h2>
        <span class="muted-text" style="font-size:0.85rem;">See the Surface Traps &amp; Abyssal Gems you could have picked</span>
      </div>

      ${s.results
        .map((r, idx) => {
          const { surfaceTraps, abyssalGems, allSorted } = getSurfaceAndAbyss(r.question);
          const oppRound = s.challengeData?.results?.[idx];
          return `
            <div class="catch-item">
              <div class="catch-item-top">
                <div>
                  <div class="muted-text" style="font-size:0.8rem;">Q${idx + 1} &bull; ${escapeHtml(PACKS[r.question.pack]?.name || '')}</div>
                  <strong style="font-size:1.06rem;">${escapeHtml(r.question.prompt)}</strong>
                  <div style="margin-top:6px; font-size:0.94rem;">
                    Your pick:
                    <strong style="color:${r.tier.color};">
                      ${r.matched ? escapeHtml(r.canonical) : r.rawInput ? `"${escapeHtml(r.rawInput)}" (Miss)` : 'Skipped / Timed out'}
                    </strong>
                    ${
                      oppRound
                        ? `<span class="muted-text" style="margin-left:10px; font-size:0.85rem;">| ${escapeHtml(s.challengeData.challenger)}: <strong>${escapeHtml(oppRound.canonical)}</strong> (${oppRound.depth}m)</span>`
                        : ''
                    }
                  </div>
                </div>
                <div style="text-align:right; flex-shrink:0;">
                  <div class="mono" style="font-size:1.3rem; font-weight:800; color:${r.tier.color};">${r.depth}m</div>
                  <div style="font-size:0.78rem; color:${r.tier.color};">${r.tier.emoji} ${escapeHtml(r.tier.name)}</div>
                </div>
              </div>

              <div class="compare-cols">
                <div class="mini-panel">
                  <div class="mini-panel-title">🦐 Surface Traps (Most Obvious)</div>
                  ${surfaceTraps
                    .map(
                      (a) => `
                    <div class="mini-row">
                      <span>${escapeHtml(a.canonical)}</span>
                      <span class="mono" style="color:#38bdf8;">${a.depth}m (${a.pct}%)</span>
                    </div>`
                    )
                    .join('')}
                </div>
                <div class="mini-panel">
                  <div class="mini-panel-title">👑 Abyssal Gems (Deepest Cuts)</div>
                  ${abyssalGems
                    .map(
                      (a) => `
                    <div class="mini-row">
                      <span>${escapeHtml(a.canonical)}</span>
                      <span class="mono" style="color:#f472b6;">${a.depth}m (${a.pct}%)</span>
                    </div>`
                    )
                    .join('')}
                </div>
              </div>

              <details>
                <summary style="cursor:pointer; font-size:0.84rem; color:var(--text-muted);">
                  View all ${allSorted.length} accepted answers
                </summary>
                <div class="all-answers-pills">
                  ${allSorted
                    .map((a) => {
                      const t = getTierForDepth(a.depth);
                      return `<span class="ans-pill" style="border-color:${t.color}44;">${escapeHtml(a.canonical)} <strong class="mono" style="color:${t.color};">${a.depth}m</strong></span>`;
                    })
                    .join('')}
                </div>
              </details>
            </div>
          `;
        })
        .join('')}
    </section>
  `;

  document.getElementById('share-score-btn').onclick = () =>
    copyText(buildShareSummaryText(s), 'Score card copied for Discord / chat!');
  document.getElementById('challenge-friend-btn').onclick = () =>
    copyText(buildChallengeUrl(s), 'Friend Challenge Link copied! Send it to duel.');
  document.getElementById('play-again-btn').onclick = () =>
    startSoloDive({ mode: 'unlimited', pack: s.pack, seed: `unl-${Date.now()}-${Math.random()}` });
  document.getElementById('catch-home-btn').onclick = () => renderHome();
}

// =========================================================
// LIVE MULTIPLAYER ROOMS (SSE + REST)
// =========================================================
async function createLiveRoom() {
  const save = loadSave();
  try {
    const res = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nickname: save.nickname,
        buddyId: save.selectedBuddyId,
        pack: 'all',
        questionCount: 7,
        timerSeconds: 30
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not create room');
    connectToRoom(data.code, data.playerId, data.room);
  } catch (err) {
    showToast(err.message);
  }
}

async function joinLiveRoom(code) {
  const save = loadSave();
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nickname: save.nickname,
        buddyId: save.selectedBuddyId
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not join room');
    connectToRoom(data.code, data.playerId, data.room);
  } catch (err) {
    showToast(err.message);
  }
}

function connectToRoom(code, playerId, initialRoomState) {
  clearTimers();
  leaveRoomConnection();

  const es = new EventSource(`/api/rooms/${code}/stream?playerId=${encodeURIComponent(playerId)}`);
  state.room = {
    code,
    playerId,
    data: initialRoomState,
    eventSource: es,
    recordedFinished: false
  };
  state.view = 'room';

  es.addEventListener('state', (ev) => {
    try {
      const nextRoom = JSON.parse(ev.data);
      const prevPhase = state.room?.data?.phase;
      const prevRound = state.room?.data?.roundIndex;
      state.room.data = nextRoom;

      if (nextRoom.phase === 'reveal' && prevPhase !== 'reveal') {
        const mySub = nextRoom.reveal?.submissions?.find((x) => x.playerId === playerId);
        sound.playDepthResult(mySub?.depth || 0);
      }

      if (nextRoom.phase === 'finished' && !state.room.recordedFinished) {
        state.room.recordedFinished = true;
        const me = nextRoom.players.find((p) => p.id === playerId);
        const myResults = (nextRoom.history || []).map((h) => {
          const sub = h.submissions.find((x) => x.playerId === playerId);
          return { depth: sub?.depth || 0 };
        });
        recordDiveCompletion({
          mode: 'multiplayer',
          results: myResults,
          totalDepth: me?.totalDepth || 0,
          questionCount: nextRoom.totalRounds || 7,
          isMultiplayer: true
        });
        syncHeader();
      }

      // Avoid destroying text input if we're in the same question round and just player lock-ins updated
      if (nextRoom.phase === 'question' && prevPhase === 'question' && prevRound === nextRoom.roundIndex) {
        updateRoomLockInStrip(nextRoom);
      } else {
        renderRoomView();
      }
    } catch {
      // Ignore parse glitches
    }
  });

  es.onerror = () => {
    // Browser EventSource retries automatically
  };

  renderRoomView();
}

function updateRoomLockInStrip(roomData) {
  const strip = document.getElementById('room-players-strip');
  if (!strip) return;
  strip.innerHTML = roomData.players
    .map((p) => {
      const b = getBuddy(p.buddyId);
      return `
        <div class="player-chip ${p.lockedIn ? 'locked' : ''}">
          <div class="player-left">
            <span>${b.emoji}</span>
            <span class="player-name">${escapeHtml(p.nickname)}</span>
          </div>
          <span style="font-size:0.78rem; font-weight:700; color:${p.lockedIn ? '#6ee7b7' : 'var(--text-muted)'};">
            ${p.lockedIn ? 'Locked ✓' : 'Typing...'}
          </span>
        </div>
      `;
    })
    .join('');

  const mySubmission = roomData.mySubmission;
  const stageBody = document.getElementById('room-stage-body');
  if (mySubmission && stageBody && !stageBody.dataset.lockedRendered) {
    stageBody.dataset.lockedRendered = '1';
    stageBody.innerHTML = `
      <div class="splash-box" style="background:rgba(56,189,248,0.12); border-color:rgba(56,189,248,0.4);">
        <strong>🔒 Answer locked in!</strong>
        <p class="muted-text" style="font-size:0.92rem;">
          You guessed <strong>"${escapeHtml(mySubmission.rawInput || '—')}"</strong>. Waiting for other divers or the timer...
        </p>
      </div>
    `;
  }
}

function renderRoomView() {
  clearTimers();
  const r = state.room?.data;
  const myId = state.room?.playerId;
  if (!r) return renderHome();

  const isHost = r.hostId === myId;
  const me = r.players.find((p) => p.id === myId);
  updateOceanTheme(me?.totalDepth || 0, r.totalRounds || 7);

  if (r.phase === 'lobby') {
    const inviteUrl = `${window.location.origin}/?room=${r.code}`;
    mainView.innerHTML = `
      <section class="card">
        <div class="room-banner">
          <div>
            <div class="hero-eyebrow">🚢 Submarine Party Lobby</div>
            <h2 style="font-size:1.55rem; margin-top:8px;">Gather your anime crew!</h2>
            <p class="muted-text" style="font-size:0.9rem; margin-top:4px;">Share the 4-letter code or invite link so friends can join.</p>
          </div>
          <div class="room-code-box">
            <div>
              <div style="font-size:0.72rem; color:var(--text-muted); text-transform:uppercase;">Room Code</div>
              <div class="room-code">${r.code}</div>
            </div>
            <button id="copy-invite-btn" class="btn btn-primary btn-sm" type="button">Copy Invite Link</button>
          </div>
        </div>
      </section>

      <section class="card" style="display:grid; gap:14px;">
        <div class="section-head">
          <h3 class="section-title">🤿 Divers On Board (${r.players.length}/16)</h3>
          <button id="leave-room-btn" class="btn btn-ghost btn-sm" type="button">Leave Room</button>
        </div>
        <div class="players-grid">
          ${r.players
            .map((p) => {
              const b = getBuddy(p.buddyId);
              return `
                <div class="player-chip">
                  <div class="player-left">
                    <span style="font-size:1.35rem;">${b.emoji}</span>
                    <span class="player-name">${escapeHtml(p.nickname)}</span>
                  </div>
                  ${p.isHost ? '<span class="badge" style="color:#fbbf24;">HOST</span>' : '<span class="muted-text" style="font-size:0.78rem;">Ready</span>'}
                </div>
              `;
            })
            .join('')}
        </div>
      </section>

      <section class="card" style="display:grid; gap:16px;">
        <h3 class="section-title">⚙️ Dive Settings ${isHost ? '' : '<span class="muted-text" style="font-size:0.85rem;font-weight:500;">(Host controls)</span>'}</h3>
        <div class="settings-grid">
          <div>
            <label class="field-label" for="cfg-pack">Anime Pack</label>
            <select id="cfg-pack" class="input" ${isHost ? '' : 'disabled'}>
              ${Object.values(PACKS)
                .map((p) => `<option value="${p.id}" ${r.config.pack === p.id ? 'selected' : ''}>${p.icon} ${escapeHtml(p.name)}</option>`)
                .join('')}
            </select>
          </div>
          <div>
            <label class="field-label" for="cfg-rounds">Questions</label>
            <select id="cfg-rounds" class="input" ${isHost ? '' : 'disabled'}>
              ${[5, 7, 10]
                .map((n) => `<option value="${n}" ${r.config.questionCount === n ? 'selected' : ''}>${n} Prompts (${(n * 1000).toLocaleString()}m max)</option>`)
                .join('')}
            </select>
          </div>
          <div>
            <label class="field-label" for="cfg-timer">Timer per Question</label>
            <select id="cfg-timer" class="input" ${isHost ? '' : 'disabled'}>
              ${[20, 30, 45]
                .map((t) => `<option value="${t}" ${r.config.timerSeconds === t ? 'selected' : ''}>${t} seconds</option>`)
                .join('')}
            </select>
          </div>
        </div>

        <div style="display:flex; justify-content:flex-end;">
          ${
            isHost
              ? `<button id="start-room-btn" class="btn btn-pink" type="button">🚀 Launch Dive!</button>`
              : `<span class="muted-text">Waiting for host to launch the dive...</span>`
          }
        </div>
      </section>
    `;

    document.getElementById('copy-invite-btn').onclick = () =>
      copyText(inviteUrl, `Copied invite link for room ${r.code}!`);
    document.getElementById('leave-room-btn').onclick = () => {
      leaveRoomConnection();
      renderHome();
    };

    if (isHost) {
      const pushConfig = () => {
        fetch(`/api/rooms/${r.code}/config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            playerId: myId,
            pack: document.getElementById('cfg-pack').value,
            questionCount: Number(document.getElementById('cfg-rounds').value),
            timerSeconds: Number(document.getElementById('cfg-timer').value)
          })
        }).catch(() => {});
      };
      document.getElementById('cfg-pack').onchange = pushConfig;
      document.getElementById('cfg-rounds').onchange = pushConfig;
      document.getElementById('cfg-timer').onchange = pushConfig;
      document.getElementById('start-room-btn').onclick = () => {
        fetch(`/api/rooms/${r.code}/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playerId: myId })
        }).catch(() => {});
      };
    }
    return;
  }

  if (r.phase === 'question' && r.currentQuestion) {
    const q = r.currentQuestion;
    const packInfo = PACKS[q.pack] || PACKS.all;
    const myBuddy = getBuddy(me?.buddyId || state.save.selectedBuddyId);
    const timerSec = r.config.timerSeconds || 30;
    const clientOffset = Date.now() - (r.serverNow || Date.now());
    const endsAtLocal = r.roundEndsAt + clientOffset;

    mainView.innerHTML = `
      <div class="dive-layout">
        ${renderDepthGaugeHtml(me?.totalDepth || 0, r.totalRounds, [], myBuddy.emoji)}

        <section class="card prompt-card">
          <div class="prompt-header">
            <div class="round-badges">
              <span class="badge">Room ${r.code}</span>
              <span class="badge">Round ${r.roundIndex + 1} / ${r.totalRounds}</span>
              <span class="badge" style="color:${packInfo.accent};">${packInfo.icon} ${escapeHtml(packInfo.name)}</span>
            </div>

            <div class="timer-ring-wrap">
              <svg width="62" height="62" viewBox="0 0 62 62">
                <circle cx="31" cy="31" r="26" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="5"></circle>
                <circle id="timer-arc" cx="31" cy="31" r="26" fill="none" stroke="#38bdf8" stroke-width="5"
                  stroke-linecap="round" stroke-dasharray="163.36" stroke-dashoffset="0"></circle>
              </svg>
              <span id="timer-text" class="timer-text">${timerSec}</span>
            </div>
          </div>

          <div>
            <h2 class="prompt-question">${escapeHtml(q.prompt)}</h2>
            <p class="prompt-hint">${escapeHtml(q.hint)}</p>
          </div>

          <div id="room-stage-body">
            ${
              r.mySubmission
                ? `<div class="splash-box" style="background:rgba(56,189,248,0.12); border-color:rgba(56,189,248,0.4);">
                    <strong>🔒 Answer locked in!</strong>
                    <p class="muted-text">Waiting for other divers...</p>
                  </div>`
                : `<form id="room-answer-form" class="answer-form">
                    <input id="room-answer-input" class="input answer-input" autocomplete="off" autofocus
                      placeholder="Type your answer before your friends do..." maxlength="80" />
                    <button class="btn btn-primary" type="submit">Lock In 🔒</button>
                  </form>`
            }
          </div>

          <div>
            <div class="field-label">Crew Status</div>
            <div id="room-players-strip" class="players-grid"></div>
          </div>
        </section>
      </div>
    `;

    updateRoomLockInStrip(r);

    const form = document.getElementById('room-answer-form');
    const inputEl = document.getElementById('room-answer-input');
    if (inputEl) inputEl.focus();
    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const val = inputEl.value.trim();
        sound.playLockIn();
        await fetch(`/api/rooms/${r.code}/answer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playerId: myId, answer: val })
        }).catch(() => {});
      };
    }

    const totalMs = timerSec * 1000;
    const circumference = 2 * Math.PI * 26;
    const arcEl = document.getElementById('timer-arc');
    const timerTextEl = document.getElementById('timer-text');

    state.roomTimerInterval = setInterval(() => {
      const remMs = Math.max(0, endsAtLocal - Date.now());
      const remSec = Math.ceil(remMs / 1000);
      const ratio = Math.min(1, remMs / totalMs);
      if (arcEl) {
        arcEl.style.strokeDashoffset = String(circumference * (1 - ratio));
        arcEl.style.stroke = remSec <= 7 ? '#fb7185' : '#38bdf8';
      }
      if (timerTextEl) {
        timerTextEl.textContent = String(remSec);
        timerTextEl.classList.toggle('timer-urgent', remSec <= 7);
      }
      if (remSec !== state.lastTickSec && remSec <= 7 && remSec > 0) {
        state.lastTickSec = remSec;
        sound.playTick(true);
      }
    }, 100);
    return;
  }

  if (r.phase === 'reveal' && r.reveal) {
    const rev = r.reveal;
    const isLast = r.roundIndex + 1 >= r.totalRounds;
    mainView.innerHTML = `
      <section class="card" style="display:grid; gap:18px;">
        <div class="section-head">
          <div>
            <div class="badge">Round ${r.roundIndex + 1} / ${r.totalRounds} Reveal</div>
            <h2 style="font-size:1.45rem; margin-top:8px;">${escapeHtml(rev.question.prompt)}</h2>
          </div>
          ${
            isHost
              ? `<button id="room-next-btn" class="btn btn-pink" type="button">${isLast ? 'Final Podium! 🏆' : 'Next Prompt &rarr;'}</button>`
              : `<span class="muted-text">Waiting for host to continue...</span>`
          }
        </div>

        <div style="display:grid; gap:10px;">
          ${rev.submissions
            .map((sub, i) => {
              const b = getBuddy(sub.buddyId);
              const t = getTierForDepth(sub.depth);
              return `
                <div class="player-chip" style="border-color:${t.color}55; background:${t.bg};">
                  <div class="player-left" style="gap:12px;">
                    <span class="mono muted-text">#${i + 1}</span>
                    <span style="font-size:1.5rem;">${b.emoji}</span>
                    <div>
                      <strong>${escapeHtml(sub.nickname)}</strong>
                      <div style="font-size:0.86rem; color:var(--text-muted);">
                        ${
                          sub.matched
                            ? `Picked <strong>${escapeHtml(sub.canonical)}</strong> (${sub.pct}%)`
                            : sub.rawInput
                              ? `Guessed "${escapeHtml(sub.rawInput)}" (Miss)`
                              : 'No answer'
                        }
                      </div>
                    </div>
                  </div>
                  <div style="text-align:right;">
                    <div class="mono" style="font-size:1.25rem; font-weight:800; color:${t.color};">+${sub.depth}m</div>
                    <div style="font-size:0.78rem; color:var(--text-muted);">Total: ${sub.totalDepth.toLocaleString()}m</div>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>

        <div class="compare-cols">
          <div class="mini-panel">
            <div class="mini-panel-title">🦐 Surface Traps</div>
            ${rev.surfaceTraps
              .map((a) => `<div class="mini-row"><span>${escapeHtml(a.canonical)}</span><span class="mono" style="color:#38bdf8;">${a.depth}m</span></div>`)
              .join('')}
          </div>
          <div class="mini-panel">
            <div class="mini-panel-title">👑 Abyssal Gems</div>
            ${rev.abyssalGems
              .map((a) => `<div class="mini-row"><span>${escapeHtml(a.canonical)}</span><span class="mono" style="color:#f472b6;">${a.depth}m</span></div>`)
              .join('')}
          </div>
        </div>
      </section>
    `;

    if (isHost) {
      document.getElementById('room-next-btn').onclick = () => {
        fetch(`/api/rooms/${r.code}/next`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playerId: myId })
        }).catch(() => {});
      };
    }
    return;
  }

  if (r.phase === 'finished') {
    const winner = r.players[0];
    mainView.innerHTML = `
      <section class="card" style="display:grid; gap:18px;">
        <div class="catch-hero">
          <div>
            <div class="hero-eyebrow">🏆 Final Trench Podium &bull; Room ${r.code}</div>
            <h2 style="font-size:1.8rem; margin-top:8px;">
              ${getBuddy(winner?.buddyId).emoji} ${escapeHtml(winner?.nickname || 'Diver')} wins at ${(winner?.totalDepth || 0).toLocaleString()}m!
            </h2>
          </div>
          <div class="hero-actions">
            ${
              isHost
                ? `<button id="room-rematch-btn" class="btn btn-pink" type="button">🔄 Play Rematch</button>`
                : `<span class="muted-text">Host can start a rematch!</span>`
            }
            <button id="room-exit-btn" class="btn btn-ghost" type="button">🏠 Leave Room</button>
          </div>
        </div>

        <div style="display:grid; gap:10px;">
          ${r.players
            .map((p, idx) => {
              const b = getBuddy(p.buddyId);
              const rank = getOverallRank(p.totalDepth, r.totalRounds);
              const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`;
              return `
                <div class="player-chip" style="padding:14px 18px;">
                  <div class="player-left" style="gap:12px;">
                    <span style="font-size:1.35rem;">${medal}</span>
                    <span style="font-size:1.6rem;">${b.emoji}</span>
                    <div>
                      <strong>${escapeHtml(p.nickname)}</strong>
                      <div style="font-size:0.8rem; color:${rank.color};">${rank.badge} ${escapeHtml(rank.title)}</div>
                    </div>
                  </div>
                  <div class="mono" style="font-size:1.45rem; font-weight:800; color:#7dd3fc;">${p.totalDepth.toLocaleString()}m</div>
                </div>
              `;
            })
            .join('')}
        </div>
      </section>

      <section class="card" style="display:grid; gap:12px;">
        <h3 class="section-title">🎣 Round-by-Round Catch</h3>
        ${(r.history || [])
          .map(
            (h, idx) => `
          <div class="catch-item">
            <strong>Q${idx + 1}: ${escapeHtml(h.question.prompt)}</strong>
            <div class="all-answers-pills">
              ${h.submissions
                .slice()
                .sort((a, b) => b.depth - a.depth)
                .map((sub) => {
                  const t = getTierForDepth(sub.depth);
                  return `<span class="ans-pill" style="border-color:${t.color}66;">${escapeHtml(sub.nickname)}: <strong>${escapeHtml(sub.canonical || sub.rawInput || 'Miss')}</strong> (${sub.depth}m)</span>`;
                })
                .join('')}
            </div>
          </div>`
          )
          .join('')}
      </section>
    `;

    document.getElementById('room-exit-btn').onclick = () => {
      leaveRoomConnection();
      renderHome();
    };
    if (isHost) {
      document.getElementById('room-rematch-btn').onclick = () => {
        fetch(`/api/rooms/${r.code}/reset`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playerId: myId })
        }).catch(() => {});
      };
    }
  }
}

// =========================================================
// BOOTSTRAP
// =========================================================
async function checkServerHealth() {
  try {
    const res = await fetch('/api/health', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      state.liveServerAvailable = Boolean(data.ok);
    }
  } catch {
    state.liveServerAvailable = false;
  }
}

function initListeners() {
  document.getElementById('brand-btn').onclick = () => {
    if (state.room) leaveRoomConnection();
    renderHome();
  };
  document.getElementById('buddy-btn').onclick = openBuddiesModal;
  document.getElementById('help-btn').onclick = openHelpModal;
  document.getElementById('sound-btn').onclick = () => {
    const next = loadSave();
    next.muted = !next.muted;
    writeSave(next);
    syncHeader();
    if (!next.muted) sound.playBubble();
  };
  modalBackdrop.onclick = (e) => {
    if (e.target === modalBackdrop) closeModal();
  };
}

async function boot() {
  syncHeader();
  initListeners();
  await checkServerHealth();

  const params = new URLSearchParams(window.location.search);
  const roomParam = params.get('room');
  const challengeParam = params.get('challenge');

  if (challengeParam) {
    const ch = decodeChallenge(challengeParam);
    if (ch) {
      startSoloDive({ mode: 'challenge', challengeData: ch });
      return;
    }
    showToast('Invalid friend challenge link.');
  }

  if (roomParam) {
    const code = roomParam.trim().toUpperCase().slice(0, 6);
    renderHome(code);
    if (state.liveServerAvailable) {
      showToast(`Room ${code} ready — click Join Room!`);
    }
    return;
  }

  renderHome();
}

boot();
