/**
 * Pixel-art Infinity Castle: endless wooden rooms turned every which way, around a shaft the player falls down.
 * Rooms are made up from their position, so the castle never ends. Drawn small, scaled up with pixelated rendering.
 */
import { getSprite } from './sprites.js';

const DEPTH_PX = 1900; // low-res pixels fallen over a perfect run
const GLYPH = {
  0: [7, 5, 5, 5, 7], 1: [2, 6, 2, 2, 7], 2: [7, 1, 7, 4, 7], 3: [7, 1, 7, 1, 7], 4: [5, 5, 7, 1, 1],
  5: [7, 4, 7, 1, 7], 6: [7, 4, 7, 5, 7], 7: [7, 1, 1, 2, 2], 8: [7, 5, 7, 5, 7], 9: [7, 5, 7, 1, 7]
};
const ROOM = 64; // rooms are square so they can be turned on their side
const KINDS = 6;

const hash = (n) => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};
const at = (x, y, k = 0) => hash(x * 17.3 + y * 91.7 + k * 5.1 + 3);
const mod = (n, m) => ((n % m) + m) % m;

const WOOD = { dark: '#1c0d0c', mid: '#3a1b14', light: '#5c2c1c', edge: '#8a4a28' };
const PAPER = { glow: '#ffd98c', warm: '#f0ac52', dim: '#8f5a2c', off: '#4a2a1e' };

/** One room, facing up. Lit rooms have lamplight behind the paper. */
function paintRoom(kind, lit) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = ROOM;
  const c = cv.getContext('2d');
  const r = (x, y, w, h, col) => {
    c.fillStyle = col;
    c.fillRect(x, y, w, h);
  };
  const paper = lit ? PAPER.warm : PAPER.off;
  const hot = lit ? PAPER.glow : PAPER.dim;
  const shoji = (x, y, w, h) => {
    r(x, y, w, h, WOOD.mid);
    r(x + 1, y + 1, w - 2, h - 2, paper);
    r(x + 2, y + Math.floor(h * 0.35), w - 4, Math.floor(h * 0.4), hot);
    for (let i = x + 5; i < x + w - 2; i += 5) r(i, y + 1, 1, h - 2, WOOD.mid);
    for (let j = y + 5; j < y + h - 2; j += 6) r(x + 1, j, w - 2, 1, WOOD.mid);
  };
  const lantern = (x, y) => {
    r(x + 2, y - 4, 1, 4, WOOD.edge);
    r(x, y, 5, 1, WOOD.dark);
    r(x - 1, y + 1, 7, 6, lit ? '#ff9a3c' : '#6b3420');
    r(x, y + 2, 5, 4, lit ? '#ffe3a1' : '#8a4a28');
    r(x, y + 7, 5, 1, WOOD.dark);
  };
  r(0, 0, ROOM, ROOM, WOOD.dark);
  r(3, 3, 58, 58, '#26110f');
  if (kind === 0) {
    // Four sliding doors under a carved beam
    r(3, 8, 58, 4, WOOD.light);
    for (let i = 0; i < 4; i++) shoji(5 + i * 14, 14, 13, 38);
    r(3, 53, 58, 8, WOOD.light);
    for (let i = 3; i < 61; i += 8) r(i, 53, 1, 8, WOOD.mid);
  } else if (kind === 1) {
    // Staircase
    shoji(34, 6, 26, 18);
    for (let i = 0; i < 9; i++) {
      r(4 + i * 6, 52 - i * 5, 60 - i * 6 - 3, 2, WOOD.edge);
      r(4 + i * 6, 54 - i * 5, 60 - i * 6 - 3, 3, WOOD.mid);
    }
    r(4, 57, 57, 4, WOOD.light);
    lantern(10, 14);
  } else if (kind === 2) {
    // Corridor running away from you
    for (let i = 0; i < 6; i++) {
      const p = 3 + i * 5;
      r(p, p, 58 - i * 10, 58 - i * 10, i % 2 ? WOOD.mid : WOOD.light);
      r(p + 1, p + 1, 56 - i * 10, 56 - i * 10, i % 2 ? '#2b1310' : '#33170f');
      r(p + 1, p + 4, 2, 48 - i * 10, paper);
      r(p + 55 - i * 10, p + 4, 2, 48 - i * 10, paper);
    }
    r(29, 27, 6, 10, hot);
  } else if (kind === 3) {
    // Tatami room with lanterns
    shoji(6, 8, 22, 26);
    shoji(36, 8, 22, 26);
    r(3, 38, 58, 23, lit ? '#6f6a34' : '#38361f');
    r(3, 38, 58, 1, WOOD.edge);
    r(32, 39, 1, 22, WOOD.dark);
    r(3, 50, 58, 1, WOOD.dark);
    lantern(30, 12);
  } else if (kind === 4) {
    // Balcony with a red railing
    r(3, 6, 58, 5, WOOD.light);
    shoji(8, 13, 48, 24);
    r(3, 41, 58, 2, '#a3302b');
    r(3, 50, 58, 2, '#a3302b');
    for (let i = 5; i < 60; i += 7) r(i, 40, 2, 16, '#7d2320');
    r(3, 56, 58, 5, WOOD.light);
    lantern(5, 17);
    lantern(54, 17);
  } else {
    // Tower of small windows under a tiled roof
    for (let i = 0; i < 5; i++) r(3 + i * 2, 14 - i * 2, 58 - i * 4, 2, i % 2 ? '#2d2531' : '#453a4b');
    for (let j = 0; j < 3; j++) {
      for (let i = 0; i < 3; i++) shoji(7 + i * 18, 19 + j * 14, 14, 10);
      r(3, 30 + j * 14, 58, 2, WOOD.light);
    }
  }
  // Frame
  r(0, 0, ROOM, 3, WOOD.light);
  r(0, ROOM - 3, ROOM, 3, WOOD.mid);
  r(0, 0, 3, ROOM, WOOD.light);
  r(ROOM - 3, 0, 3, ROOM, WOOD.mid);
  r(0, 0, ROOM, 1, WOOD.edge);
  return cv;
}

const rooms = new Map();
/** A room turned by quarter turns. */
function room(kind, turn, lit) {
  const key = `${kind}|${turn}|${lit}`;
  if (!rooms.has(key)) {
    const src = paintRoom(kind, lit);
    const cv = document.createElement('canvas');
    cv.width = cv.height = ROOM;
    const c = cv.getContext('2d');
    c.imageSmoothingEnabled = false;
    c.translate(ROOM / 2, ROOM / 2);
    c.rotate((turn * Math.PI) / 2);
    c.drawImage(src, -ROOM / 2, -ROOM / 2);
    rooms.set(key, cv);
  }
  return rooms.get(key);
}

export function initCastle(canvas) {
  if (!canvas) return { setDepth() {}, setScene() {}, setDiver() {}, react() {} };
  const ctx = canvas.getContext('2d');
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  let W = 0;
  let H = 0;
  let S = 3;
  let level = 0.62; // how far down the screen you fall; lower on phones, where questions are taller
  let shade = null;
  let scene = 'home';
  let diverId = 'chibi-krill';
  let target = 0;
  let depth = 0;
  let max = 7000;
  let cam = null;
  let mood = null; // 'plunge' | 'miss'
  let moodAt = 0;
  let space = null; // open space for the slayer, checked a few times a second
  let spaceAt = 0;
  let spot = null; // where the slayer is now
  let t = 0;
  let last = performance.now();
  const embers = Array.from({ length: 40 }, (_, i) => ({ x: hash(i), y: hash(i + 50), s: 0.3 + hash(i + 90) }));

  function resize() {
    S = window.innerWidth < 640 ? 2 : 3;
    level = window.innerWidth < 700 ? 0.69 : 0.62;
    W = Math.ceil(window.innerWidth / S);
    H = Math.ceil(window.innerHeight / S);
    canvas.width = W;
    canvas.height = H;
    shade = null;
  }
  resize();
  window.addEventListener('resize', resize);

  const px = (x, y, w, h, c) => {
    ctx.fillStyle = c;
    ctx.fillRect(Math.round(x), Math.round(y), w, h);
  };

  function number(n, x, y, c) {
    for (const ch of String(n)) {
      GLYPH[ch].forEach((row, j) => {
        for (let b = 0; b < 3; b++) if (row & (4 >> b)) px(x + b, y + j, 1, 1, c);
      });
      x += 4;
    }
  }

  /** A wall of rooms. Whole rows slide sideways, the way the castle rearranges itself. */
  function drawWall({ size, scroll, skip, gap, slide, seed }) {
    const first = Math.floor(scroll / size) - 1;
    for (let gy = first; gy * size - scroll < H + size; gy++) {
      const dir = at(0, gy, seed) > 0.5 ? 1 : -1;
      const shift = dir * (t * slide * (0.4 + at(1, gy, seed)) + Math.sin(t * 0.5 + gy) * slide);
      const from = Math.floor(-shift / size) - 1;
      for (let gx = from; gx * size + shift < W + size; gx++) {
        if (at(gx, gy, seed + 1) < skip) continue;
        const x = Math.round(gx * size + shift);
        // Nearer walls leave the shaft open
        if (gap && x + size > W / 2 - gap && x < W / 2 + gap) continue;
        const flicker = at(gx, gy, seed + 2) > 0.97 ? Math.sin(t * 9 + gx) > 0 : true;
        const lit = at(gx, gy, seed + 3) > 0.42 && flicker;
        const turn = at(gx, gy, seed + 4) < 0.45 ? 0 : 1 + Math.floor(at(gx, gy, seed + 5) * 3);
        ctx.drawImage(room(Math.floor(at(gx, gy, seed + 6) * KINDS), turn, lit), x, Math.round(gy * size - scroll), size - 1, size - 1);
      }
    }
  }

  function tint(color) {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, H);
  }

  /** Dark shaft down the middle, so text on top stays easy to read. */
  function drawShaft() {
    if (!shade) {
      shade = ctx.createLinearGradient(0, 0, W, 0);
      shade.addColorStop(0, 'rgba(8,3,8,.16)');
      shade.addColorStop(0.26, 'rgba(8,3,8,.5)');
      shade.addColorStop(0.5, 'rgba(8,3,8,.66)');
      shade.addColorStop(0.74, 'rgba(8,3,8,.5)');
      shade.addColorStop(1, 'rgba(8,3,8,.16)');
    }
    tint(shade);
  }

  function drawRuler(camY) {
    if (scene !== 'dive') return;
    for (let m = 0; m <= max; m += 100) {
      const y = H * level + (m / max) * DEPTH_PX - camY;
      if (y < -5 || y > H + 5) continue;
      const major = m % 500 === 0;
      px(W - (major ? 9 : 4), y, major ? 9 : 4, 1, 'rgba(255,206,140,.6)');
      if (major) number(m, W - 12 - String(m).length * 4, y - 2, 'rgba(255,206,140,.8)');
    }
  }

  function drawFalling(speed) {
    const n = calm.matches ? 0 : Math.min(26, Math.round(speed / 6));
    for (let i = 0; i < n; i++) {
      const x = hash(i * 3.7 + Math.floor(t * 14)) * W;
      const y = hash(i * 9.1 + Math.floor(t * 14)) * H;
      px(x, y, 1, 12 + hash(i) * 26, 'rgba(255,224,170,.28)');
    }
  }

  /** Looks for open space between the question and the answer box, or beside them on wide screens. */
  function findSpace() {
    const main = document.getElementById('main-view');
    const dock = main?.querySelector('.answer-dock .dock-inner');
    if (!dock) return { x: W / 2, top: 0, bottom: H };
    const parts = [...main.children].filter((el) => !el.classList.contains('answer-dock'));
    const top = Math.max(0, ...parts.map((el) => el.getBoundingClientRect().bottom)) / S;
    const bottom = dock.getBoundingClientRect().top / S;
    if (bottom - top >= 62) return { x: W / 2, top, bottom };
    return window.innerWidth >= 1000 ? { x: W / 2 + 310 / S + 44, top: 0, bottom } : null;
  }

  function drawDiver(camY, follow) {
    if (scene !== 'dive') {
      spot = null;
      return;
    }
    if (t - spaceAt > 0.2 || t < spaceAt || !spot || calm.matches) {
      space = findSpace();
      spaceAt = t;
    }
    if (!space) return;
    const spr = getSprite(diverId, t % 3.7 < 0.14);
    const age = performance.now() - moodAt;
    const fall = Math.min(H * (level + 0.08), H * level + (depth / max) * DEPTH_PX - camY);
    const goal = { x: space.x, y: Math.max(space.top + 34, Math.min(space.bottom - 36, fall)) };
    spot = spot ? { x: spot.x + (goal.x - spot.x) * follow, y: spot.y + (goal.y - spot.y) * follow } : goal;
    let { x } = spot;
    let y = spot.y + Math.sin(t * 2.2) * 2;
    let rot = Math.sin(t * 1.4) * 0.08;
    if (mood === 'miss' && age < 500 && !calm.matches) x += Math.sin(age / 22) * 4 * (1 - age / 500);
    if (mood === 'plunge' && age < 900 && !calm.matches) {
      rot = (age / 900) * Math.PI * 4;
      y -= Math.sin((age / 900) * Math.PI) * 10;
    }
    for (const [r, a] of [[52, 0.025], [45, 0.03], [38, 0.035], [31, 0.04], [24, 0.05]]) {
      for (let j = -r; j < r; j += 2) {
        const w = Math.round(Math.sqrt(r * r - j * j));
        px(Math.round(x) - w, Math.round(y) + j, w * 2, 2, `rgba(255,180,90,${a})`);
      }
    }
    ctx.save();
    ctx.translate(Math.round(x), Math.round(y));
    ctx.rotate(rot);
    ctx.drawImage(spr, -spr.width / 2, -spr.height / 2);
    ctx.restore();
  }

  function frame(now) {
    const dt = Math.min(0.2, Math.max(0, now - last) / 1000);
    last = now;
    if (!calm.matches) t += dt;
    const follow = (speed) => (calm.matches ? 1 : 1 - Math.exp(-dt * speed));
    depth += (target - depth) * follow(2.6);

    const want = (depth / max) * DEPTH_PX + (scene === 'dive' ? 0 : window.scrollY / S);
    if (cam === null) cam = want;
    const prev = cam;
    cam += (want - cam) * follow(scene === 'home' ? 9 : 4);
    const camY = Math.round(cam);
    const drift = t * (scene === 'dive' ? 9 : 5); // you never stop falling
    const k = Math.min(1, depth / max);

    ctx.imageSmoothingEnabled = false;
    px(0, 0, W, H, '#0a0407');
    drawWall({ size: 32, scroll: camY * 0.35 + drift * 0.4, skip: 0.05, gap: 0, slide: 0.8, seed: 11 });
    tint('rgba(14,5,12,.46)');
    drawWall({ size: ROOM, scroll: camY * 0.8 + drift, skip: 0.22, gap: W * 0.17, slide: 1.6, seed: 47 });
    // Warm near the gate, blood red in the middle, violet-black at the bottom
    tint(k < 0.5 ? `rgba(120,14,24,${0.04 + k * 0.5})` : `rgba(44,8,70,${0.2 + (k - 0.5) * 0.7})`);
    drawShaft();
    for (const e of embers) {
      const y = mod(e.y * H - (camY * 0.9 + drift * 2) * e.s, H);
      const x = e.x * W + Math.sin(t * e.s + e.y * 9) * 8;
      px(x, y, 1, e.s > 0.9 ? 2 : 1, `rgba(255,196,110,${0.2 + e.s * 0.35})`);
    }
    drawFalling(dt > 0 ? Math.abs(cam - prev) / dt : 0);
    drawRuler(camY);
    drawDiver(camY, follow(8));
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    setDepth(totalDepth, maxDepth = 7000) {
      max = Math.max(1, maxDepth);
      target = Math.max(0, Math.min(max, totalDepth));
    },
    setScene(next) {
      scene = next;
      document.body.dataset.scene = next;
    },
    setDiver(id) {
      diverId = id;
    },
    react(kind) {
      mood = kind;
      moodAt = performance.now();
    }
  };
}
