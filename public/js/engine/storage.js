import { DIVE_BUDDIES } from '../data/buddies.js';
import { getTodayDateStr } from './matcher.js';

const STORAGE_KEY = 'anikrillion_save_v1';

export const DEFAULT_NICKNAME = 'OtakuDiver';

const KEY_KEY = 'anikrillion_player_v1';
let keyThisVisit = null;

/** A secret that tells the leaderboard which row is yours. */
export function playerKey() {
  const fresh = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  try {
    keyThisVisit ||= localStorage.getItem(KEY_KEY) || fresh();
    localStorage.setItem(KEY_KEY, keyThisVisit);
  } catch {
    keyThisVisit ||= fresh(); // storage is blocked: good until the page closes
  }
  return keyThisVisit;
}

function defaultState() {
  return {
    nickname: DEFAULT_NICKNAME,
    selectedBuddyId: 'chibi-krill',
    muted: false,
    streak: 0,
    lastDailyDate: null,
    totalDives: 0,
    bestDepth: 0,
    totalMeters: 0,
    krillionHits: 0,
    unlockedBuddies: DIVE_BUDDIES.filter((b) => b.defaultUnlocked).map((b) => b.id),
    dailyRecords: {} // { 'YYYY-MM-DD': { totalDepth, results, completedAt } }
  };
}

export function loadSave() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    return {
      ...defaultState(),
      ...parsed,
      unlockedBuddies: Array.from(
        new Set([
          ...DIVE_BUDDIES.filter((b) => b.defaultUnlocked).map((b) => b.id),
          ...(Array.isArray(parsed.unlockedBuddies) ? parsed.unlockedBuddies : [])
        ])
      ),
      dailyRecords: parsed.dailyRecords || {}
    };
  } catch {
    return defaultState();
  }
}

export function writeSave(save) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(save));
  } catch {
    // Ignore quota errors
  }
}

const SEEN_KEY = 'anikrillion_seen_v1';

/** Ids of questions this player has been asked, oldest first. */
export function loadSeen() {
  try {
    const list = JSON.parse(localStorage.getItem(SEEN_KEY));
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function markSeen(id) {
  try {
    const list = loadSeen().filter((x) => x !== id);
    list.push(id);
    localStorage.setItem(SEEN_KEY, JSON.stringify(list.slice(-6000)));
  } catch {
    // Private windows may block storage; the game still works, it just can't remember
  }
}

const UNFINISHED_KEY = 'anikrillion_unfinished_v1';

/**
 * Daily dives that were started but not finished, by date: { ids, results, clock }.
 * `clock` is { remMs, at, tries } while a question is open: the time left at the moment `at`. It keeps running
 * while you are away, so closing the page never buys time.
 */
function loadAllUnfinished() {
  try {
    const all = JSON.parse(localStorage.getItem(UNFINISHED_KEY));
    return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

function writeUnfinished(all) {
  try {
    const recent = Object.keys(all).sort().slice(-20); // the archive only goes back 14 days
    localStorage.setItem(UNFINISHED_KEY, JSON.stringify(Object.fromEntries(recent.map((d) => [d, all[d]]))));
  } catch {
    // Storage may be blocked; the game still works, but a refresh starts over
  }
}

export function loadUnfinished(dateStr) {
  const p = loadAllUnfinished()[dateStr];
  return Array.isArray(p?.ids) && Array.isArray(p.results) ? p : null;
}

export function saveUnfinished(dateStr, progress) {
  writeUnfinished({ ...loadAllUnfinished(), [dateStr]: progress });
}

export function forgetUnfinished(dateStr) {
  const all = loadAllUnfinished();
  delete all[dateStr];
  writeUnfinished(all);
}

/** Time left on an open question, counting the time away. */
export function clockLeft(clock, now = Date.now()) {
  if (!clock || !Number.isFinite(clock.remMs) || !Number.isFinite(clock.at)) return 0;
  return Math.max(0, clock.remMs - Math.max(0, now - clock.at));
}

/** The date of a daily whose question is still open right now, as after a refresh. */
export function findOpenDaily(now = Date.now()) {
  const all = loadAllUnfinished();
  return Object.keys(all).find((d) => loadUnfinished(d) && clockLeft(all[d].clock, now) > 0) || null;
}

const ROOM_KEY = 'anikrillion_room_v1';

/**
 * The room this player is in: { code, playerId, recorded }. This tab's copy survives a refresh. The browser's copy
 * lets you back in after closing the tab, and is kept apart so two tabs can still be two players.
 */
export function loadRoom(fromThisTab = true) {
  try {
    const room = JSON.parse((fromThisTab ? sessionStorage : localStorage).getItem(ROOM_KEY));
    return typeof room?.code === 'string' && typeof room.playerId === 'string' ? room : null;
  } catch {
    return null;
  }
}

export function saveRoom(room) {
  try {
    for (const store of [sessionStorage, localStorage]) store.setItem(ROOM_KEY, JSON.stringify(room));
  } catch {
    // Storage may be blocked; the game still works, but a refresh leaves the room
  }
}

export function forgetRoom() {
  try {
    const mine = loadRoom();
    sessionStorage.removeItem(ROOM_KEY);
    // Another tab may be in a room of its own
    if (loadRoom(false)?.playerId === mine?.playerId) localStorage.removeItem(ROOM_KEY);
  } catch {
    // Nothing was saved
  }
}

function getYesterdayStr(dateStr) {
  const dt = new Date(`${dateStr}T00:00:00`);
  dt.setDate(dt.getDate() - 1);
  return getTodayDateStr(dt);
}

export function recordDiveCompletion({
  mode,
  dateStr = null,
  results = [],
  totalDepth = 0,
  questionCount = 7,
  isMultiplayer = false
}) {
  const save = loadSave();
  const newlyUnlocked = [];

  save.totalDives += 1;
  save.totalMeters += totalDepth;
  if (totalDepth > save.bestDepth) save.bestDepth = totalDepth;

  const hasDeepCut = results.some((r) => r.depth >= 750);
  const krillionCount = results.filter((r) => r.depth >= 1000).length;
  save.krillionHits += krillionCount;

  if (mode === 'daily' && dateStr) {
    save.dailyRecords[dateStr] = {
      totalDepth,
      results: results.map((r) => ({
        questionId: r.questionId,
        rawInput: r.rawInput,
        matched: r.matched,
        canonical: r.canonical,
        depth: r.depth,
        pct: r.pct
      })),
      completedAt: Date.now()
    };

    const today = getTodayDateStr();
    if (dateStr === today) {
      if (save.lastDailyDate === getYesterdayStr(today)) {
        save.streak += 1;
      } else if (save.lastDailyDate !== today) {
        save.streak = 1;
      }
      save.lastDailyDate = today;
    }
  }

  if (mode === 'daily' && dateStr) forgetUnfinished(dateStr);

  const unlock = (id) => {
    if (!save.unlockedBuddies.includes(id)) {
      save.unlockedBuddies.push(id);
      const buddy = DIVE_BUDDIES.find((b) => b.id === id);
      if (buddy) newlyUnlocked.push(buddy);
    }
  };

  if (questionCount >= 7 && totalDepth >= 4000) unlock('golden-koi');
  if (hasDeepCut) unlock('abyssal-jelly');
  if (krillionCount > 0) unlock('leviathan');
  if (isMultiplayer) unlock('nakama-turtle');
  if (save.totalDives >= 3 || save.streak >= 2) unlock('evil-krill');

  writeSave(save);
  return { save, newlyUnlocked };
}
