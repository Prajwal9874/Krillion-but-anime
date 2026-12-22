import { PACKS, QUESTIONS } from './data/questions.js';
import { DIVE_BUDDIES, ZONES, TIERS, getTierForDepth, getZoneForTotalDepth, getOverallRank } from './data/buddies.js';
import {
  matchAnswer,
  normalizeText,
  getTodayDateStr,
  getArchiveDates,
  getDiveNumber,
  getDailyQuestions,
  getQuestionsForSeed,
  inPlay,
  questionsByIds,
  encodeChallenge,
  decodeChallenge
} from './engine/matcher.js';
import { sound } from './engine/audio.js';
import {
  loadSave,
  writeSave,
  recordDiveCompletion,
  loadSeen,
  markSeen,
  loadRoom,
  saveRoom,
  forgetRoom,
  loadUnfinished,
  saveUnfinished,
  clockLeft,
  findOpenDaily,
  DEFAULT_NICKNAME
} from './engine/storage.js';
import { initCastle } from './ui/castle.js';
import { setCompanion, hideCompanion } from './ui/companion.js';
import { spriteImg, faceImg, livingImg } from './ui/sprites.js';
import { celebrate, cancelCelebration } from './ui/celebrate.js';
import { setupAnswerLists, setupExamples } from './ui/answerList.js';
import { mountBoard, refreshBoard } from './ui/leaderboard.js';

const mainView = document.getElementById('main-view');
const modalBackdrop = document.getElementById('modal-backdrop');
const modalCard = document.getElementById('modal-card');
const toastContainer = document.getElementById('toast-container');

const castle = initCastle(document.getElementById('castle-canvas'));

const state = {
  save: loadSave(),
  liveServerAvailable: false,
  isOwner: false, // may save permanent overrules
  locked: false, // the game wants a password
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

function updateScene(totalDepth = 0, questionCount = 7, scene = 'page') {
  castle.setScene(scene);
  castle.setDepth(totalDepth, questionCount * 1000);
}

function syncHeader() {
  state.save = loadSave();
  const buddy = getBuddy(state.save.selectedBuddyId);
  document.getElementById('streak-val').textContent = state.save.streak;
  document.getElementById('header-buddy').innerHTML = faceImg(buddy.id, 28);
  castle.setDiver(buddy.id);
  document.getElementById('header-nickname').textContent = state.save.nickname;
  document.getElementById('sound-btn').textContent = state.save.muted ? 'sound off' : 'sound on';
  sound.setMuted(state.save.muted);
}

function clearTimers() {
  cancelCelebration();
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
    forgetRoom();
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
      <h2 class="section-title">How to play</h2>
      <button class="btn btn-ghost btn-sm" id="close-modal-btn" type="button">Close</button>
    </div>
    <div class="mini-panel">
      <ul>
        <li>7 anime prompts per dive. 30 seconds each.</li>
        <li>Name one thing that fits. There are no choices to pick from.</li>
        <li>Every right answer earns at least 100m, and the rarer it is, the more it earns.</li>
        <li>On most questions, the rarest tenth of the answers are worth 1,000m each.</li>
        <li>English, romaji, short names and small typos all count.</li>
        <li>If your answer isn't on our list, an AI referee checks it. Guess as often as you like until time runs out.</li>
        <li>A perfect dive reaches Muzan's hall at 7,000m.</li>
        <li>The Hashira you earn stays by the answer box for the next question.</li>
      </ul>
    </div>
    <div class="mini-panel">
      <div class="mini-panel-title">Score tiers, weakest to strongest</div>
      <div style="display: grid; gap: 6px;">
        ${TIERS.map(
          (t) => `
          <div class="mini-row tier-row">
            <span class="tier-name">${t.sprite ? faceImg(t.sprite, 40) : '<i class="face"></i>'}<span><strong style="color:${t.color}">${escapeHtml(t.name)}</strong><small>${escapeHtml(t.subtitle)}</small></span></span>
            <span class="mono" style="color:${t.color}">${t.range}</span>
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
      <h2 class="section-title">Your slayer</h2>
      <button class="btn btn-ghost btn-sm" id="close-modal-btn" type="button">Done</button>
    </div>
    <div>
      <label class="field-label" for="profile-nick-input">Your nickname (used on the leaderboard, in rooms and in challenges)</label>
      <div class="join-row">
        <input id="profile-nick-input" class="input" maxlength="18" value="${escapeHtml(save.nickname)}" />
        <button id="save-nick-btn" class="btn btn-primary btn-sm" type="button">Save</button>
      </div>
    </div>
    <div class="compare-cols">
      <div class="mini-panel">
        <div class="mini-panel-title">Best 7-Q Dive</div>
        <div class="mono" style="font-size:27px;color:var(--cyan);">${save.bestDepth.toLocaleString()}m</div>
      </div>
      <div class="mini-panel">
        <div class="mini-panel-title">Anillion hits (1,000m)</div>
        <div class="mono" style="font-size:27px;color:var(--pink);">${save.krillionHits}</div>
      </div>
    </div>
    ${state.isOwner || !state.liveServerAvailable ? '' : '<button id="owner-btn" class="link-btn" type="button" style="justify-self:start;text-align:left">Own this game? Sign in as owner</button>'}
    <div>
      <div class="field-label">Choose your slayer (${save.unlockedBuddies.length}/${DIVE_BUDDIES.length} Unlocked)</div>
      <div class="buddy-grid">
        ${DIVE_BUDDIES.map((b) => {
          const unlocked = save.unlockedBuddies.includes(b.id);
          const selected = save.selectedBuddyId === b.id;
          return `
            <button type="button" class="buddy-tile ${selected ? 'selected' : ''} ${unlocked ? '' : 'locked'}"
              data-buddy-id="${b.id}" style="--c:${b.color}" aria-pressed="${selected}" ${unlocked ? '' : 'disabled'}>
              ${spriteImg(b.id, 112)}
              <span>${escapeHtml(b.name)}</span>
              <small>${escapeHtml(unlocked ? b.title : b.unlockHint)}</small>
            </button>
          `;
        }).join('')}
      </div>
    </div>
  `;
  modalBackdrop.classList.remove('hidden');
  document.getElementById('close-modal-btn').onclick = closeModal;

  const ownerBtn = document.getElementById('owner-btn');
  if (ownerBtn) {
    ownerBtn.onclick = () => {
      closeModal();
      if (state.room) leaveRoomConnection();
      clearTimers();
      state.solo = null;
      state.view = 'home';
      renderGate();
    };
  }

  document.getElementById('save-nick-btn').onclick = () => {
    const val = document.getElementById('profile-nick-input').value.trim().slice(0, 18) || DEFAULT_NICKNAME;
    const next = loadSave();
    next.nickname = val;
    writeSave(next);
    syncHeader();
    refreshBoard();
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
      if (state.view === 'home' && document.getElementById('hero-btn')) showHero(getBuddy(id));
      refreshBoard();
      openBuddiesModal();
    };
  });
}

// =========================================================
// HOME / DIVE DECK
// =========================================================
function renderHome(prefillRoomCode = '') {
  clearTimers();
  hideCompanion();
  state.view = 'home';
  state.solo = null;
  updateScene(0, 7, 'home');
  window.scrollTo(0, 0);

  const today = getTodayDateStr();
  const diveNum = getDiveNumber(today);
  const save = loadSave();
  const dailyDone = Boolean(save.dailyRecords[today]);
  const started = dailyDone ? null : loadUnfinished(today);

  const live = state.liveServerAvailable;
  const hero = getBuddy(save.selectedBuddyId);
  mainView.innerHTML = `
    <section class="surface">
      <h1 class="logo" aria-label="Anillion">${[...'ANILLION'].map((c, i) => `<span aria-hidden="true" style="--i:${i}">${c}</span>`).join('')}</h1>
      <p class="logo-sub">the daily anime dive</p>
      <p class="logo-desc">7 prompts · 30 seconds each · rarer answers fall deeper</p>

      <button id="hero-btn" class="hero" type="button" style="--c:${hero.color}" title="Choose your slayer">
        <span class="hero-stage">${livingImg(hero.id)}</span>
        <span class="hero-plate"><b>${escapeHtml(hero.name)}</b> ${escapeHtml(hero.title)}</span>
      </button>

      <div class="descend">
        ${
          dailyDone
            ? `<button id="view-daily-btn" class="begin-btn" type="button">See today's run: ${save.dailyRecords[today].totalDepth.toLocaleString()}m</button>`
            : `<button id="play-daily-btn" class="begin-btn" type="button"><i>▼</i>${started ? 'Continue descent' : 'Begin descent'}<i>▼</i></button>`
        }
        <div class="descend-row">
          <span>dive #${diveNum} · ${started ? `${started.results.length} of ${started.ids.length} done · ` : ''}${countUnseen().toLocaleString()} new prompts left</span>
          <div>
            <button id="mode-archive" class="btn btn-sm" type="button">Archive</button>
            <button id="mode-packs" class="btn btn-sm" type="button">Themed packs</button>
            <button id="play-unlimited-btn" class="btn btn-sm" type="button">Unlimited</button>
          </div>
        </div>
      </div>
    </section>

    ${
      live
        ? `<section class="home-block">
      <h2 class="section-title">Today's leaderboard</h2>
      <div id="board" class="board" aria-live="polite"></div>
    </section>`
        : ''
    }

    <section class="home-block">
      <h2 class="section-title">Dive with friends</h2>
      <p>${
        live
          ? 'Open a room and share its code. Everyone gets the same prompts at the same time.'
          : 'Live rooms need the game server (npm start). You can still challenge a friend after any dive.'
      }</p>
      <div class="friend-row">
        <button id="host-room-btn" class="btn btn-pink" type="button" ${live ? '' : 'disabled'}>Open a room</button>
        <form id="join-room-form" class="join-row">
          <input id="join-code-input" class="input code-input" maxlength="6" placeholder="CODE" aria-label="Room code"
            value="${escapeHtml(prefillRoomCode)}" ${live ? '' : 'disabled'} />
          <button class="btn" type="submit" ${live ? '' : 'disabled'}>Join</button>
        </form>
      </div>
    </section>

    <section class="home-block" id="packs">
      <h2 class="section-title">Themed packs</h2>
      <div class="packs-list">
        ${Object.values(PACKS)
          .filter((p) => p.id !== 'all')
          .map(
            (p) => `
              <button class="pack-row" type="button" data-pack="${p.id}">
                <i style="--c:${p.accent}"></i>
                <span class="name">${escapeHtml(p.name)}</span>
                <span class="count">${QUESTIONS.filter((q) => q.pack === p.id && inPlay(q)).length} prompts</span>
                <span class="desc">${escapeHtml(p.description)}</span>
              </button>`
          )
          .join('')}
      </div>
    </section>
  `;

  if (dailyDone) {
    document.getElementById('view-daily-btn').onclick = () => openStoredDailyCatch(today);
  } else {
    document.getElementById('play-daily-btn').onclick = () => startSoloDive({ mode: 'daily', dateStr: today });
  }

  document.getElementById('hero-btn').onclick = openBuddiesModal;
  document.getElementById('play-unlimited-btn').onclick = () =>
    startSoloDive({ mode: 'unlimited', pack: 'all', seed: `unl-${Date.now()}-${Math.random()}` });
  document.getElementById('mode-packs').onclick = () =>
    document.getElementById('packs').scrollIntoView({ behavior: 'smooth' });
  document.getElementById('mode-archive').onclick = renderArchive;

  mainView.querySelectorAll('.pack-row[data-pack]').forEach((btn) => {
    btn.onclick = () => {
      const pack = btn.getAttribute('data-pack');
      startSoloDive({ mode: 'pack', pack, seed: `pack-${pack}-${Date.now()}-${Math.random()}` });
    };
  });

  if (state.liveServerAvailable) {
    mountBoard(document.getElementById('board'), today, openBuddiesModal);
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

/** Swaps the slayer on the home page without redrawing it, so a half-typed room code survives. */
function showHero(b) {
  const el = document.getElementById('hero-btn');
  el.style.setProperty('--c', b.color);
  el.querySelector('.hero-stage').innerHTML = livingImg(b.id);
  el.querySelector('.hero-plate').innerHTML = `<b>${escapeHtml(b.name)}</b> ${escapeHtml(b.title)}`;
}

function countUnseen() {
  const seen = new Set(loadSeen());
  return QUESTIONS.filter((q) => inPlay(q) && !seen.has(q.id)).length;
}

function renderArchive() {
  state.view = 'archive';
  updateScene(0, 7);
  window.scrollTo(0, 0);
  const dates = getArchiveDates(14);
  const save = loadSave();

  mainView.innerHTML = `
    <div class="card">
      <div class="section-head" style="margin-bottom:16px;">
        <div>
          <h2 class="section-title">Archive</h2>
          <p class="muted-text" style="margin-top:4px;">The last 14 daily dives.</p>
        </div>
        <button id="back-home-btn" class="btn btn-ghost btn-sm" type="button">Back</button>
      </div>
      <div class="archive-grid">
        ${dates
          .map((dt) => {
            const num = getDiveNumber(dt);
            const rec = save.dailyRecords[dt];
            return `
              <button class="log-tile ${rec ? 'done' : ''}" type="button" data-archive-date="${dt}">
                <span class="num">#${num}</span>
                <span class="muted-text">${dt}</span>
                <span>${rec ? `${rec.totalDepth.toLocaleString()}m` : loadUnfinished(dt) ? 'not finished' : 'not played'}</span>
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
  const results = questions.map((planned, idx) => {
    const r = rec.results[idx] || {};
    // The question bank may have changed since; show what was really asked
    const q = QUESTIONS.find((x) => x.id === r.questionId) || planned;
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
/** A challenge must ask exactly what the challenger was asked, whatever either player has seen. */
function getChallengeQuestions(data, seed, pack, count) {
  const ids = Array.isArray(data.q) ? data.q : [];
  const exact = ids.map((id) => QUESTIONS.find((q) => q.id === id)).filter(Boolean);
  if (exact.length && exact.length === ids.length) return exact;
  if (ids.length) showToast('Some questions in this challenge are gone, so you get similar ones.');
  return getQuestionsForSeed(seed, pack, count);
}

function startSoloDive({ mode, dateStr = null, pack = 'all', seed = null, challengeData = null }) {
  clearTimers();
  hideCompanion();
  const effectiveSeed =
    challengeData?.seed || (mode === 'daily' ? `anikrillion-daily-${dateStr}` : seed || `unl-${Date.now()}`);
  const effectivePack = challengeData?.pack || pack || 'all';
  const count = challengeData?.count || 7;
  const timerSeconds = challengeData?.timerSeconds || 30;

  // A daily can only be played once, so pick up where it was left
  const unfinished = mode === 'daily' ? loadUnfinished(dateStr) : null;
  const sameQuestions = unfinished && questionsByIds(unfinished.ids);

  const questions = sameQuestions
    ? sameQuestions
    : mode === 'daily'
      ? getDailyQuestions(dateStr, count)
      : challengeData
        ? getChallengeQuestions(challengeData, effectiveSeed, effectivePack, count)
        : getQuestionsForSeed(effectiveSeed, effectivePack, count, QUESTIONS, loadSeen());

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

  if (sameQuestions) {
    const s = state.solo;
    s.results = unfinished.results.slice(0, questions.length).map((r, i) => ({ ...r, question: questions[i], tier: getTierForDepth(r.depth) }));
    s.totalDepth = s.results.reduce((sum, r) => sum + r.depth, 0);
    s.index = s.results.length;
    if (s.index >= questions.length) return finishSoloDive();
    if (unfinished.clock && clockLeft(unfinished.clock) <= 0) showToast('Your clock kept running while you were away.');
    return renderSoloQuestion(unfinished.clock);
  }
  renderSoloQuestion();
}

/** Remembers how far a daily is, so a refresh can't restart it. */
function saveDailyProgress(clock = null) {
  const s = state.solo;
  if (s?.mode !== 'daily') return;
  saveUnfinished(s.dateStr, {
    ids: s.questions.map((q) => q.id),
    results: s.results.map(({ question, tier, ...rest }) => rest),
    clock
  });
}

const ZONE_SHORT = ['Gate', 'Paper halls', 'Stairs', 'Upper moons', 'Muzan'];
function zoneShort(totalDepth, questionCount) {
  return ZONE_SHORT[ZONES.indexOf(getZoneForTotalDepth(totalDepth, questionCount))];
}

function renderHud(totalDepth, questionCount, results = [], index = results.length) {
  return `
    <div class="hud">
      <div class="hud-box">
        <div class="hud-label">Depth</div>
        <div class="hud-val"><span id="hud-depth">${totalDepth.toLocaleString()}</span>m</div>
      </div>
      <div class="pips hud-mid" role="img" aria-label="Prompt ${index + 1} of ${questionCount}">
        ${Array.from({ length: questionCount }, (_, i) => {
          const r = results[i];
          const bg = r ? r.tier.color : i < index ? 'var(--cyan)' : '';
          return `<span class="pip ${i === index ? 'now' : ''}" ${bg ? `style="background:${bg}"` : ''}></span>`;
        }).join('')}
      </div>
      <div class="hud-box">
        <div class="hud-label">Zone</div>
        <div class="hud-val zone" id="hud-zone">${zoneShort(totalDepth, questionCount)}</div>
      </div>
    </div>
  `;
}

function countUp(el, from, to, ms = 1100) {
  const start = performance.now();
  const step = (now) => {
    if (!el.isConnected) return;
    const k = Math.min(1, Math.max(0, now - start) / ms);
    el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))).toLocaleString();
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function renderTimer(seconds) {
  return `<div class="lamp"><span id="timer-text" class="timer-text">${escapeHtml(seconds)}</span></div>`;
}

function paintTimer(remMs, totalMs) {
  const sec = Math.ceil(remMs / 1000);
  const text = document.getElementById('timer-text');
  if (text) text.textContent = String(sec);
  const bar = document.getElementById('timer-fill');
  if (bar) bar.style.width = `${Math.min(1, remMs / totalMs) * 100}%`;
  document.querySelector('.answer-dock')?.classList.toggle('urgent', sec <= 7);
  if (sec !== state.lastTickSec && sec <= 7 && sec > 0) {
    state.lastTickSec = sec;
    sound.playTick(true);
  }
}

/** `clock` is set when coming back to a question that was already open. */
function renderSoloQuestion(clock = null) {
  clearTimers();
  const s = state.solo;
  const q = s.questions[s.index];
  markSeen(q.id);
  const packInfo = PACKS[q.pack] || PACKS.all;
  const remMs = clock ? Math.min(clockLeft(clock), s.timerSeconds * 1000) : s.timerSeconds * 1000;
  updateScene(s.totalDepth, s.questions.length, 'dive');
  window.scrollTo(0, 0);

  mainView.innerHTML = `
    ${renderHud(s.totalDepth, s.questions.length, s.results)}
    <section class="card prompt-card" id="stage-card">
      <div class="prompt-meta">
        <span>Prompt ${s.index + 1} of ${s.questions.length}</span>
        <span>${escapeHtml(packInfo.name)}</span>
        ${s.challengeData ? `<span>vs ${escapeHtml(s.challengeData.challenger)}</span>` : ''}
      </div>
      <h2 class="prompt-question">${escapeHtml(q.prompt)}</h2>
      <p class="prompt-hint">${escapeHtml(q.hint)}</p>
    </section>

    <div class="answer-dock">
      <div class="dock-inner" id="dock">
        <div class="dock-row">
          ${renderTimer(Math.ceil(remMs / 1000))}
          <form id="answer-form">
            <input id="answer-input" class="input answer-input" autocomplete="off" spellcheck="false" autofocus
              placeholder="type one answer…" aria-label="Your answer" maxlength="80" />
            <button class="btn btn-pink" type="submit">Dive</button>
          </form>
        </div>
        <div class="timer-bar"><b id="timer-fill"></b></div>
        <div class="dock-foot">
          <span id="dock-note" class="dock-note" role="status">English or romaji. Small typos are fine.</span>
          <button id="skip-btn" class="link-btn" type="button">skip for 0m</button>
        </div>
      </div>
    </div>
  `;

  const inputEl = document.getElementById('answer-input');
  inputEl.focus();

  s.remMs = remMs;
  s.tries = Array.isArray(clock?.tries) ? clock.tries : [];
  s.judging = false;
  startSoloTimer();

  document.getElementById('answer-form').onsubmit = (e) => {
    e.preventDefault();
    submitSoloAnswer(inputEl.value, false);
  };
  document.getElementById('skip-btn').onclick = () => submitSoloAnswer('', true);
}

/** Counts down from whatever is left, so the clock can stop while the referee decides. */
function startSoloTimer() {
  const s = state.solo;
  const totalMs = s.timerSeconds * 1000;
  let last = Date.now();
  saveDailyProgress({ remMs: s.remMs, at: last, tries: s.tries });
  state.timerInterval = setInterval(() => {
    const now = Date.now();
    s.remMs = Math.max(0, s.remMs - (now - last));
    last = now;
    paintTimer(s.remMs, totalMs);
    if (s.remMs <= 0) submitSoloAnswer(document.getElementById('answer-input')?.value, true);
  }, 100);
}

function setDockNote(html, kind = '') {
  const el = document.getElementById('dock-note');
  if (!el) return;
  el.className = `dock-note ${kind}`;
  el.innerHTML = html;
}

function missNote(answer, { repeat, reason, checked }) {
  const said = `"${escapeHtml(answer)}"`;
  if (repeat) return `You already tried ${said}.`;
  if (reason) return `${said} doesn't count. ${escapeHtml(reason)} <b>Try again!</b>`;
  return `${said} ${checked ? "doesn't count." : "isn't on the list, and the referee couldn't check it."} <b>Try again!</b>`;
}

function setDockBusy(busy) {
  const form = document.querySelector('.answer-dock form');
  form?.querySelectorAll('input, button').forEach((el) => (el.disabled = busy));
  document.querySelector('.answer-dock')?.classList.toggle('busy', busy);
  const skip = document.getElementById('skip-btn');
  if (skip) skip.disabled = busy;
}

async function askReferee(questionId, answer) {
  if (!state.liveServerAvailable) return null;
  try {
    const res = await fetch('/api/judge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionId, answer }),
      signal: AbortSignal.timeout(9000)
    });
    return res.ok ? (await res.json()).verdict : null;
  } catch {
    return null;
  }
}

async function submitSoloAnswer(rawInput, isFinal) {
  const s = state.solo;
  if (!s || s.currentResult || s.judging) return;

  const q = s.questions[s.index];
  let trimmed = String(rawInput || '').trim();
  if (!trimmed && !isFinal) return; // Enter on an empty box does nothing; "skip" is the way out
  clearTimers();

  const sameTry = (t) => normalizeText(t.rawInput, true) === normalizeText(trimmed, true);
  let res = matchAnswer(q, trimmed);
  let verdict = null;

  if (!res.matched && trimmed) {
    const repeat = s.tries.find(sameTry);
    if (!repeat) {
      const round = s.index;
      s.judging = true;
      setDockBusy(true);
      setDockNote('The referee is checking…');
      verdict = await askReferee(q.id, trimmed);
      // They may have left the dive while we waited
      if (state.solo !== s || s.index !== round || state.view !== 'dive') return;
      s.judging = false;
      setDockBusy(false);
      if (!verdict?.matched) s.tries.push({ rawInput: trimmed, reason: verdict?.reason || '' });
    }
    // Wrong answers don't end the round: the clock picks up where it stopped
    if (!verdict?.matched && !isFinal) {
      setDockNote(missNote(trimmed, repeat ? { repeat: true } : { reason: verdict?.reason, checked: Boolean(verdict) }), 'bad');
      sound.playDepthResult(0);
      castle.react('miss');
      const input = document.getElementById('answer-input');
      input.focus();
      input.select();
      startSoloTimer();
      return;
    }
  }

  // Out of time: show the last real try
  const lastTry = s.tries[s.tries.length - 1];
  if (!res.matched && !verdict?.matched && lastTry) trimmed = lastTry.rawInput;

  const entry = {
    question: q,
    questionId: q.id,
    rawInput: trimmed,
    matched: res.matched,
    canonical: res.answer ? res.answer.canonical : null,
    depth: res.depth,
    pct: res.pct,
    why: res.why || '',
    tier: res.tier,
    matchType: res.matchType,
    reason: verdict?.reason || (res.matched ? '' : lastTry?.reason || ''),
    judged: Boolean(verdict),
    tries: s.tries.map((t) => t.rawInput)
  };
  if (verdict?.matched) {
    Object.assign(entry, {
      matched: true,
      canonical: verdict.canonical,
      depth: verdict.depth,
      pct: verdict.pct,
      why: verdict.why || '',
      tier: verdict.tier,
      matchType: 'referee'
    });
  }
  showSoloResult(entry);
}

function showSoloResult(entry) {
  const s = state.solo;
  const q = entry.question;
  const trimmed = entry.rawInput;
  s.currentResult = entry;
  s.results.push(entry);
  s.totalDepth += entry.depth;
  saveDailyProgress();

  sound.playDepthResult(entry.depth);
  castle.react(entry.matched ? 'plunge' : 'miss');
  if (!entry.matched) hideCompanion();
  updateScene(s.totalDepth, s.questions.length, 'dive');

  // HUD: count the depth up and pop this round's pip
  countUp(document.getElementById('hud-depth'), s.totalDepth - entry.depth, s.totalDepth);
  document.getElementById('hud-zone').textContent = zoneShort(s.totalDepth, s.questions.length);
  const pip = mainView.querySelectorAll('.pip')[s.index];
  pip.className = 'pip pop';
  pip.style.background = entry.tier.color;

  let showMs = 0;
  if (entry.matched) {
    let run = 0;
    for (let i = s.results.length - 1; i >= 0 && s.results[i].matched; i--) run += 1;
    showMs = celebrate({ tier: entry.tier, depth: entry.depth, answer: entry.canonical, streak: run });
    // The Hashira you earned keeps you company on the next question
    setCompanion(entry.tier.sprite, entry.tier.color, Math.max(0, showMs - 300));
  }

  const t = entry.tier;
  const isLast = s.index + 1 >= s.questions.length;
  const corrected = entry.matchType === 'fuzzy' && trimmed ? ` You typed "${escapeHtml(trimmed)}".` : '';
  const tries = entry.tries || [];
  // You can accept any wrong try, or cancel an answer the referee let through
  const canOverrule = !state.isOwner ? [] : !entry.matched ? tries.slice(-8) : entry.judged ? [trimmed] : [];

  // A new node restarts the entrance animation
  const card = document.createElement('section');
  card.className = `card prompt-card result ${entry.matched ? 'hit' : 'miss'}`;
  card.style.setProperty('--c', t.color);
  card.style.setProperty('--wait', `${Math.max(0, showMs - 250)}ms`);
  card.innerHTML = `
    <div class="result-top">
      <div>
        <div class="result-tier">${entry.matched ? `${escapeHtml(t.name)} · ${escapeHtml(t.subtitle)}` : trimmed ? 'Defeated' : 'No answer'}</div>
        <div class="result-name">${
          entry.matched
            ? escapeHtml(entry.canonical)
            : trimmed
              ? `"${escapeHtml(trimmed)}" isn't on the list`
              : 'You stayed put this round'
        }</div>
      </div>
      <div class="result-depth">+${entry.depth}m</div>
    </div>
    <p class="result-q">${
      entry.matched
        ? entry.matchType === 'referee'
          ? `Referee: ${escapeHtml(entry.reason || 'That counts.')} ${escapeHtml(entry.why || '')}`
          : `${escapeHtml(entry.why || '')}${corrected}`
        : `${entry.reason ? `Referee: ${escapeHtml(entry.reason)} ` : ''}${tries.length > 1 ? `You tried ${tries.length} answers.` : ''}`
    }</p>
    ${canOverrule
      .map(
        (t, i) =>
          `<button class="link-btn" type="button" data-overrule-try="${i}">${entry.matched ? 'Overrule: this is wrong' : `Overrule: "${escapeHtml(t)}" should count`}</button>`
      )
      .join(' ')}
  `;
  card.id = 'stage-card';
  document.getElementById('stage-card').replaceWith(card);
  card.querySelectorAll('[data-overrule-try]').forEach((btn) => {
    const answer = canOverrule[Number(btn.dataset.overruleTry)];
    btn.onclick = async () => {
      btn.disabled = true;
      const res = await fetch('/api/overrule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: entry.questionId, answer, valid: !entry.matched })
      }).catch(() => null);
      const verdict = res?.ok ? (await res.json()).verdict : null;
      if (!verdict) {
        showToast('Could not overrule.');
        btn.disabled = false;
        return;
      }
      if (state.solo !== s || s.currentResult !== entry) return;
      s.totalDepth -= entry.depth;
      s.results.pop();
      showSoloResult({
        ...entry,
        rawInput: answer,
        matched: verdict.matched,
        canonical: verdict.canonical,
        depth: verdict.depth,
        pct: verdict.pct,
        why: verdict.why || '',
        tier: verdict.tier,
        reason: verdict.reason,
        judged: true,
        tries: entry.matched ? [...tries, answer] : tries,
        matchType: verdict.matched ? 'referee' : 'miss'
      });
      showToast(verdict.saved ? 'Saved. This ruling will stick.' : 'Counted, but it could not be saved for next time.');
    };
  });

  document.getElementById('dock').innerHTML = `
    <button id="next-q-btn" class="btn btn-primary dock-next" type="button">${isLast ? 'See your run' : 'Fall deeper'}</button>`;
  document.querySelector('.answer-dock').classList.remove('urgent');

  const nextBtn = document.getElementById('next-q-btn');
  // Short delay so a double-tapped Enter doesn't skip the result
  setTimeout(() => nextBtn.isConnected && nextBtn.focus({ preventScroll: true }), 500);
  nextBtn.onclick = () => {
    if (isLast) {
      finishSoloDive();
    } else {
      s.index += 1;
      s.currentResult = null;
      renderSoloQuestion();
    }
  };
}

function finishSoloDive() {
  const s = state.solo;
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
}

// =========================================================
// THE CATCH (POST-DIVE BREAKDOWN + SHARE + FRIEND DUEL)
// =========================================================
function buildShareSummaryText(s) {
  const title =
    s.mode === 'daily'
      ? `🏯 Anillion Daily #${getDiveNumber(s.dateStr)} (${s.dateStr})`
      : `🏯 Anillion Dive (${PACKS[s.pack]?.name || 'Mix'})`;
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
    q: s.questions.map((x) => x.id),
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
  hideCompanion();
  state.view = 'catch';
  const s = state.solo;
  const maxDepth = s.questions.length * 1000;
  const rank = getOverallRank(s.totalDepth, s.questions.length);
  updateScene(s.totalDepth, s.questions.length);
  window.scrollTo(0, 0);

  let duelHtml = '';
  if (s.challengeData) {
    const opp = s.challengeData;
    const diff = s.totalDepth - opp.totalDepth;
    const verdict =
      diff > 0
        ? `You dove ${diff.toLocaleString()}m deeper than ${escapeHtml(opp.challenger)}!`
        : diff < 0
          ? `${escapeHtml(opp.challenger)} beat you by ${Math.abs(diff).toLocaleString()}m!`
          : `Dead tie at ${s.totalDepth.toLocaleString()}m!`;
    duelHtml = `
      <div class="card duel-banner">
        <div class="catch-hero">
          <div>
            <div class="hero-eyebrow">Friend Challenge Duel</div>
            <h2 style="font-size:28px; margin-top:8px;">${verdict}</h2>
          </div>
          <div style="display:flex; gap:18px; align-items:center;">
            <div style="text-align:center;">
              <div class="muted-text">You</div>
              <div class="mono" style="font-size:28px; color:var(--cyan);">${s.totalDepth.toLocaleString()}m</div>
            </div>
            <div class="muted-text">vs</div>
            <div style="text-align:center;">
              <div class="muted-text">${escapeHtml(opp.challenger)}</div>
              <div class="mono" style="font-size:28px; color:var(--pink);">${Number(opp.totalDepth).toLocaleString()}m</div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  const unlockedBanner =
    s.newlyUnlocked && s.newlyUnlocked.length > 0
      ? `
      <div class="card unlock-banner">
        <strong>New ${s.newlyUnlocked.length === 1 ? 'slayer' : 'slayers'} unlocked</strong>
        <div style="display:flex; gap:12px; flex-wrap:wrap; margin-top:8px;">
          ${s.newlyUnlocked
            .map((b) => `<span class="badge" style="text-align:center">${spriteImg(b.id, 96)}<br />${escapeHtml(b.name)}</span>`)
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
        <div class="catch-slayer" style="--c:${rank.color}">${livingImg(getBuddy(state.save.selectedBuddyId).id)}</div>
        <div class="catch-total">
          <div class="badge" style="color:${rank.color};">
            ${escapeHtml(rank.title)}
          </div>
          <div class="catch-score"><b id="catch-total">${s.totalDepth.toLocaleString()}</b>m <span>of ${maxDepth.toLocaleString()}m</span></div>
          <p class="muted-text" style=" margin-top:4px;">
            ${s.mode === 'daily' ? `Daily Dive #${getDiveNumber(s.dateStr)} (${s.dateStr})` : `${PACKS[s.pack]?.name || 'Anime Mix'} Dive`}
          </p>
        </div>

        <div class="hero-actions">
          <button id="share-score-btn" class="btn btn-primary" type="button">Share Result</button>
          <button id="challenge-friend-btn" class="btn btn-pink" type="button">Challenge a Friend</button>
          <button id="play-again-btn" class="btn btn-ghost" type="button">New Dive</button>
          <button id="catch-home-btn" class="btn btn-ghost" type="button">Home</button>
        </div>
      </div>
    </section>

    ${
      s.mode === 'daily' && state.liveServerAvailable
        ? `<section class="card" style="display:grid; gap:14px;">
      <h2 class="section-title">Leaderboard</h2>
      <div id="board" class="board" aria-live="polite"></div>
    </section>`
        : ''
    }

    <section class="card" style="display:grid; gap:14px;">
      <div class="section-head">
        <h2 class="section-title">Your answers</h2>
        <span class="muted-text">what you said each round</span>
      </div>

      ${s.results
        .map((r, idx) => {
          const oppRound = s.challengeData?.results?.[idx];
          return `
            <div class="catch-item">
              <div class="catch-item-top">
                <div>
                  <div class="muted-text">Q${idx + 1} &bull; ${escapeHtml(PACKS[r.question.pack]?.name || '')}</div>
                  <strong>${escapeHtml(r.question.prompt)}</strong>
                  ${
                    s.mode === 'daily'
                      ? `<button class="reveal-btn" type="button" data-reveal="${idx}" aria-expanded="false" aria-controls="answers-${idx}" aria-label="All answers to question ${idx + 1}" title="All answers"><span aria-hidden="true">▼</span></button>`
                      : ''
                  }
                  <div style="margin-top:6px; ">
                    Your pick:
                    <strong style="color:${r.tier.color};">
                      ${r.matched ? escapeHtml(r.canonical) : r.rawInput ? `"${escapeHtml(r.rawInput)}" (Miss)` : 'Skipped / Timed out'}
                    </strong>
                    ${r.reason ? `<div class="muted-text">Referee: ${escapeHtml(r.reason)}</div>` : ''}
                    ${
                      r.matched && r.matchType === 'fuzzy' && r.rawInput
                        ? `<span class="ans-pill" style="margin-left:6px;  color:var(--text-muted);">Auto-corrected from "${escapeHtml(r.rawInput)}"</span>`
                        : ''
                    }
                    ${
                      oppRound
                        ? `<span class="muted-text" style="margin-left:10px; ">| ${escapeHtml(s.challengeData.challenger)}: <strong>${escapeHtml(oppRound.canonical)}</strong> (${escapeHtml(oppRound.depth)}m)</span>`
                        : ''
                    }
                  </div>
                </div>
                <div class="catch-earned" style="color:${r.tier.color};">
                  <div>
                    <div class="mono">${r.depth}m</div>
                    <div>${escapeHtml(r.tier.name)}</div>
                  </div>
                  ${r.tier.sprite ? faceImg(r.tier.sprite, 48) : ''}
                </div>
              </div>
              <div class="examples" data-examples="${idx}"></div>
              ${s.mode === 'daily' ? `<div class="answer-list" id="answers-${idx}" hidden></div>` : ''}
            </div>
          `;
        })
        .join('')}
    </section>
  `;

  setupAnswerLists(mainView, s.results);
  setupExamples(mainView, (i) => s.results[i]);
  const boardEl = document.getElementById('board');
  if (boardEl) mountBoard(boardEl, s.dateStr, openBuddiesModal);
  countUp(document.getElementById('catch-total'), 0, s.totalDepth, 1400);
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
        seen: loadSeen(),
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
  const last = loadRoom(false); // been in this room before? then take the same seat
  const mine = last?.code === code ? last : null;
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nickname: save.nickname,
        buddyId: save.selectedBuddyId,
        seen: loadSeen(),
        playerId: mine?.playerId
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not join room');
    connectToRoom(data.code, data.playerId, data.room, false, data.playerId === mine?.playerId && mine.recorded);
  } catch (err) {
    showToast(err.message);
  }
}

/** After a refresh, go straight back to the room this tab was in. */
async function resumeRoom() {
  const mine = loadRoom();
  if (!mine || !state.liveServerAvailable) return false;
  const res = await fetch(`/api/rooms/${encodeURIComponent(mine.code)}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerId: mine.playerId, resume: true })
  }).catch(() => null);
  if (!res?.ok) {
    if (res?.status === 404) forgetRoom();
    return false;
  }
  const data = await res.json();
  connectToRoom(data.code, data.playerId, data.room, false, mine.recorded);
  return true;
}

function connectToRoom(code, playerId, initialRoomState, rejoin = false, recorded = false) {
  clearTimers();
  const finishedBefore = state.room?.recordedFinished;
  if (rejoin) state.room?.eventSource?.close();
  else leaveRoomConnection();

  const es = new EventSource(`/api/rooms/${code}/stream?playerId=${encodeURIComponent(playerId)}`);
  state.room = {
    code,
    playerId,
    data: initialRoomState,
    eventSource: es,
    recordedFinished: Boolean(rejoin ? finishedBefore : recorded)
  };
  saveRoom({ code, playerId, recorded: state.room.recordedFinished });
  state.view = 'room';
  if (!rejoin) hideCompanion();

  es.addEventListener('state', (ev) => {
    try {
      const nextRoom = JSON.parse(ev.data);
      const prevPhase = state.room?.data?.phase;
      const prevRound = state.room?.data?.roundIndex;
      const wasHost = state.room?.data?.hostId === playerId;
      let justRevealed = null;
      state.room.data = nextRoom;
      if (!wasHost && nextRoom.hostId === playerId) showToast("The host left, so you're the host now.");
      // A rematch is a new game to record
      if (nextRoom.phase !== 'finished' && state.room.recordedFinished) {
        state.room.recordedFinished = false;
        saveRoom({ code, playerId, recorded: false });
      }

      if (nextRoom.phase === 'reveal' && prevPhase !== 'reveal') {
        const mySub = nextRoom.reveal?.submissions?.find((x) => x.playerId === playerId);
        sound.playDepthResult(mySub?.depth || 0);
        justRevealed = mySub || null;
      }

      if (nextRoom.phase === 'finished' && !state.room.recordedFinished) {
        state.room.recordedFinished = true;
        saveRoom({ code, playerId, recorded: true });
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
        state.room.endsAtLocal = nextRoom.roundEndsAt + Date.now() - (nextRoom.serverNow || Date.now());
        updateRoomLockInStrip(nextRoom);
      } else {
        renderRoomView();
        // After the render, because rendering clears any running celebration
        if (justRevealed && !justRevealed.matched) hideCompanion();
        if (justRevealed?.matched) {
          const earned = getTierForDepth(justRevealed.depth);
          celebrate({
            tier: earned,
            depth: justRevealed.depth,
            answer: justRevealed.canonical
          });
          setCompanion(earned.sprite, earned.color);
        }
      }
    } catch {
      // Ignore parse glitches
    }
  });

  es.onerror = async () => {
    // Short drops reconnect by themselves. Closed for good means the room is gone.
    if (es.readyState !== EventSource.CLOSED || state.room?.eventSource !== es) return;
    const still = await fetch(`/api/rooms/${code}/exists`).then((r) => r.status === 200).catch(() => true);
    if (state.room?.eventSource !== es) return;
    if (still) {
      setTimeout(() => state.room?.eventSource === es && connectToRoom(code, playerId, state.room.data, true), 2000);
      return;
    }
    state.room = null;
    forgetRoom();
    clearTimers();
    await checkServerHealth();
    if (state.locked) return renderGate('You were signed out.');
    renderHome();
    showToast('That room ended because the server restarted.');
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
            ${faceImg(b.id, 38)}
            <span class="player-name">${escapeHtml(p.nickname)}</span>
          </div>
          <span style=" color:${p.lockedIn ? '#6ee7b7' : 'var(--text-muted)'};">
            ${p.lockedIn ? 'Locked' : p.judging ? 'With referee' : 'Typing...'}
          </span>
        </div>
      `;
    })
    .join('');

  const mySubmission = roomData.mySubmission;
  const stageBody = document.getElementById('room-stage-body');
  if (mySubmission && stageBody && !stageBody.dataset.lockedRendered) {
    stageBody.dataset.lockedRendered = '1';
    document.getElementById('skip-btn')?.remove();
    setDockNote('');
    stageBody.innerHTML = `
      <span>${mySubmission.rawInput ? `Locked in: "${escapeHtml(mySubmission.rawInput)}".` : 'Skipped.'} Waiting for the others…</span>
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
  updateScene(me?.totalDepth || 0, r.totalRounds || 7, r.phase === 'question' ? 'dive' : 'page');

  if (r.phase === 'lobby') {
    const inviteUrl = `${window.location.origin}/?room=${r.code}`;
    mainView.innerHTML = `
      <section class="card">
        <div class="room-banner">
          <div>
            <div class="hero-eyebrow">Room</div>
            <h2 style="font-size:33px; margin-top:8px;">Waiting for slayers</h2>
            <p class="muted-text" style=" margin-top:4px;">Share the code or the invite link.</p>
          </div>
          <div class="room-code-box">
            <div>
              <div style=" color:var(--text-muted); text-transform:uppercase;">Room Code</div>
              <div class="room-code">${r.code}</div>
            </div>
            <button id="copy-invite-btn" class="btn btn-primary btn-sm" type="button">Copy Invite Link</button>
          </div>
        </div>
      </section>

      <section class="card" style="display:grid; gap:14px;">
        <div class="section-head">
          <h3 class="section-title">Slayers (${r.players.length}/16)</h3>
          <button id="leave-room-btn" class="btn btn-ghost btn-sm" type="button">Leave Room</button>
        </div>
        <div class="players-grid">
          ${r.players
            .map((p) => {
              const b = getBuddy(p.buddyId);
              return `
                <div class="player-chip">
                  <div class="player-left">
                    ${faceImg(b.id, 38)}
                    <span class="player-name">${escapeHtml(p.nickname)}</span>
                  </div>
                  ${p.isHost ? '<span class="badge" style="color:#fbbf24;">HOST</span>' : '<span class="muted-text">Ready</span>'}
                </div>
              `;
            })
            .join('')}
        </div>
      </section>

      <section class="card" style="display:grid; gap:16px;">
        <h3 class="section-title">Settings ${isHost ? '' : '<span class="muted-text">(Host controls)</span>'}</h3>
        <div class="settings-grid">
          <div>
            <label class="field-label" for="cfg-pack">Anime Pack</label>
            <select id="cfg-pack" class="input" ${isHost ? '' : 'disabled'}>
              ${Object.values(PACKS)
                .map((p) => `<option value="${p.id}" ${r.config.pack === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`)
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
              ? `<button id="start-room-btn" class="btn btn-pink" type="button">Start the dive</button>`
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
    markSeen(q.id);
    const packInfo = PACKS[q.pack] || PACKS.all;
    const timerSec = r.config.timerSeconds || 30;
    const clientOffset = Date.now() - (r.serverNow || Date.now());
    state.room.endsAtLocal = r.roundEndsAt + clientOffset;

    mainView.innerHTML = `
      ${renderHud(me?.totalDepth || 0, r.totalRounds, [], r.roundIndex)}
      <section class="card prompt-card">
        <div class="prompt-meta">
          <span>Prompt ${r.roundIndex + 1} of ${r.totalRounds}</span>
          <span>${escapeHtml(packInfo.name)}</span>
          <span>Room ${r.code}</span>
        </div>
        <h2 class="prompt-question">${escapeHtml(q.prompt)}</h2>
        <p class="prompt-hint">${escapeHtml(q.hint)}</p>
      </section>
      <div class="crew"><div id="room-players-strip" class="players-grid"></div></div>

      <div class="answer-dock">
        <div class="dock-inner">
          <div class="dock-row">
            ${renderTimer(timerSec)}
            <div id="room-stage-body" style="flex:1; display:flex; min-width:0;">
              ${
                r.mySubmission
                  ? '<span>Locked in. Waiting for the others…</span>'
                  : `<form id="room-answer-form">
                      <input id="room-answer-input" class="input answer-input" autocomplete="off" spellcheck="false" autofocus
                        placeholder="type one answer…" aria-label="Your answer" maxlength="80" />
                      <button class="btn btn-pink" type="submit">Dive</button>
                    </form>`
              }
            </div>
          </div>
          <div class="timer-bar"><b id="timer-fill"></b></div>
          <div class="dock-foot"><span id="dock-note" class="dock-note" role="status">English or romaji. Small typos are fine.</span>
            ${r.mySubmission ? '' : '<button id="skip-btn" class="link-btn" type="button">skip for 0m</button>'}</div>
        </div>
      </div>
    `;

    updateRoomLockInStrip(r);

    const form = document.getElementById('room-answer-form');
    const inputEl = document.getElementById('room-answer-input');
    if (inputEl) inputEl.focus();
    if (form) {
      const send = async (val) => {
        sound.playLockIn();
        setDockBusy(true);
        setDockNote('Checking…');
        const res = await fetch(`/api/rooms/${r.code}/answer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playerId: myId, answer: val })
        }).catch(() => null);
        const data = res ? await res.json().catch(() => null) : null;
        if (!inputEl.isConnected) return;
        if (data?.retry) {
          setDockBusy(false);
          setDockNote(missNote(val, data), 'bad');
          sound.playDepthResult(0);
          inputEl.focus();
          inputEl.select();
        } else if (!data?.ok) {
          setDockBusy(false);
          setDockNote(escapeHtml(data?.error || 'That did not go through. Try again.'), 'bad');
        }
      };
      form.onsubmit = (e) => {
        e.preventDefault();
        const val = inputEl.value.trim();
        if (val) send(val); // an empty answer would skip the round
      };
      document.getElementById('skip-btn').onclick = () => send('');
    }

    const totalMs = timerSec * 1000;
    state.roomTimerInterval = setInterval(() => paintTimer(Math.max(0, (state.room?.endsAtLocal || 0) - Date.now()), totalMs), 100);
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
            <h2 style="font-size:30px; margin-top:8px;">${escapeHtml(rev.question.prompt)}</h2>
          </div>
          ${
            isHost
              ? `<button id="room-next-btn" class="btn btn-pink" type="button">${isLast ? 'Final Podium! ' : 'Next Prompt &rarr;'}</button>`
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
                    ${faceImg(b.id, 38)}
                    <div>
                      <strong>${escapeHtml(sub.nickname)}</strong>
                      <div style=" color:var(--text-muted);">
                        ${
                          sub.matched
                            ? `Picked <strong>${escapeHtml(sub.canonical)}</strong>${sub.why ? `. ${escapeHtml(sub.why)}` : ''}${
                                sub.matchType === 'fuzzy' && sub.rawInput && sub.rawInput.toLowerCase() !== String(sub.canonical || '').toLowerCase()
                                  ? ` <span class="ans-pill" style="margin-left:4px; padding:2px 7px; ">Auto-corrected "${escapeHtml(sub.rawInput)}" &rarr; ${escapeHtml(sub.canonical)}</span>`
                                  : ''
                              }`
                            : sub.rawInput
                              ? `Last guess "${escapeHtml(sub.rawInput)}" (Miss)${sub.tries?.length > 1 ? `, ${sub.tries.length} tries` : ''}`
                              : 'No answer'
                        }
                        ${sub.reason ? `<div>Referee: ${escapeHtml(sub.reason)}</div>` : ''}
                        ${(!isHost ? [] : !sub.matched ? (sub.tries || []).slice(-8) : sub.judged ? [sub.rawInput] : [])
                          .map(
                            (t) =>
                              `<button class="link-btn" type="button" data-overrule="${sub.playerId}" data-answer="${escapeHtml(t)}">${sub.matched ? 'Overrule: wrong' : `Overrule: "${escapeHtml(t)}" counts`}</button>`
                          )
                          .join(' ')}
                      </div>
                    </div>
                  </div>
                  <div style="text-align:right;">
                    <div class="mono" style="font-size:26px; color:${t.color};">+${sub.depth}m</div>
                    <div style=" color:var(--text-muted);">Total: ${sub.totalDepth.toLocaleString()}m</div>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>

      </section>
    `;

    mainView.querySelectorAll('[data-overrule]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        const res = await fetch(`/api/rooms/${r.code}/overrule`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playerId: myId, targetId: btn.dataset.overrule, answer: btn.dataset.answer })
        }).catch(() => null);
        if (!res?.ok) {
          showToast('Could not overrule.');
          btn.disabled = false;
        }
      };
    });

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
            <div class="hero-eyebrow">Final podium &bull; Room ${r.code}</div>
            <h2 style="font-size:38px; margin-top:8px;">
              ${spriteImg(getBuddy(winner?.buddyId).id, 96)} ${escapeHtml(winner?.nickname || 'Slayer')} wins at ${(winner?.totalDepth || 0).toLocaleString()}m!
            </h2>
          </div>
          <div class="hero-actions">
            ${
              isHost
                ? `<button id="room-rematch-btn" class="btn btn-pink" type="button">Play Rematch</button>`
                : `<span class="muted-text">Host can start a rematch!</span>`
            }
            <button id="room-exit-btn" class="btn btn-ghost" type="button">Leave Room</button>
          </div>
        </div>

        <div style="display:grid; gap:10px;">
          ${r.players
            .map((p, idx) => {
              const b = getBuddy(p.buddyId);
              const rank = getOverallRank(p.totalDepth, r.totalRounds);
              const medal = `#${idx + 1}`;
              return `
                <div class="player-chip" style="padding:14px 18px;">
                  <div class="player-left" style="gap:12px;">
                    <span style="font-size:28px;">${medal}</span>
                    ${faceImg(b.id, 38)}
                    <div>
                      <strong>${escapeHtml(p.nickname)}</strong>
                      <div style=" color:${rank.color};">${escapeHtml(rank.title)}</div>
                    </div>
                  </div>
                  <div class="mono" style="font-size:30px; color:var(--cyan);">${p.totalDepth.toLocaleString()}m</div>
                </div>
              `;
            })
            .join('')}
        </div>
      </section>

      <section class="card" style="display:grid; gap:12px;">
        <h3 class="section-title">Round-by-Round Catch</h3>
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
            <div class="examples" data-examples="${idx}"></div>
          </div>`
          )
          .join('')}
      </section>
    `;

    setupExamples(mainView, (i) => {
      const h = r.history[i];
      return {
        question: QUESTIONS.find((q) => q.id === h.question.id),
        canonical: h.submissions.find((sub) => sub.playerId === myId)?.canonical
      };
    });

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
      state.isOwner = Boolean(data.owner);
      state.locked = Boolean(data.locked);
    }
  } catch {
    state.liveServerAvailable = false;
  }
}

/** Password screen. Shown when the game is online and you haven't signed in. */
function renderGate(note = '') {
  updateScene(0, 7, 'home');
  mainView.innerHTML = `
    <section class="surface">
      <h1 class="logo" aria-label="Anillion">${[...'ANILLION'].map((c, i) => `<span aria-hidden="true" style="--i:${i}">${c}</span>`).join('')}</h1>
      <p class="logo-sub">the daily anime dive</p>
      <form id="gate-form" class="card gate">
        <label class="field-label" for="gate-input">Password from your friend</label>
        <div class="join-row">
          <input id="gate-input" class="input" type="password" autocomplete="current-password" maxlength="200" required autofocus />
          <button class="btn btn-pink" type="submit">Enter</button>
        </div>
        <p id="gate-note" class="dock-note bad" role="alert">${escapeHtml(note)}</p>
      </form>
    </section>
  `;
  const input = document.getElementById('gate-input');
  input.focus();
  document.getElementById('gate-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    let message = 'Could not reach the game. Try again.';
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: input.value })
      });
      if (res.ok) {
        await checkServerHealth();
        if (!state.locked) return openFromLink();
        message = 'Your browser blocked the sign-in cookie. Allow cookies and try again.';
      } else {
        message = (await res.json()).error || message;
      }
    } catch {
      // keep the default message
    }
    document.getElementById('gate-note').textContent = message;
    btn.disabled = false;
    input.select();
  };
}

function initListeners() {
  document.getElementById('brand-btn').onclick = () => {
    if (state.locked) return;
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
  if (state.locked) renderGate();
  else openFromLink();

  // Free hosts sleep when nothing happens, so stay awake while someone is mid-game
  setInterval(() => {
    if (document.visibilityState === 'visible' && (state.view === 'dive' || state.room)) checkServerHealth();
  }, 4 * 60 * 1000);
}

/** Opens whatever the link points at: a challenge, a room, or home. */
async function openFromLink() {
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

  // An invite to another room beats the room this tab was in
  const invited = roomParam?.trim().toUpperCase().slice(0, 6);
  if ((!invited || invited === loadRoom()?.code) && (await resumeRoom())) return;

  // Refreshed in the middle of a daily question: go straight back, the clock is running
  const openDaily = roomParam ? null : findOpenDaily();
  if (openDaily) return startSoloDive({ mode: 'daily', dateStr: openDaily });

  if (roomParam) {
    const code = invited;
    renderHome(code);
    if (state.liveServerAvailable) {
      showToast(`Room ${code} ready — click Join Room!`);
    }
    return;
  }

  renderHome();
}

boot();
