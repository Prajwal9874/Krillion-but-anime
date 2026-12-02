/**
 * Pixel-art ocean: sky + sea, with a camera that sinks as the diver scores.
 * Drawn at low resolution and scaled up with image-rendering: pixelated.
 */
import { getSprite } from './sprites.js';

const DEPTH_PX = 1900; // low-res pixels between the surface and the trench floor
const STOPS = [
  [0, [36, 104, 150]], [0.08, [28, 84, 130]], [0.25, [18, 56, 100]],
  [0.5, [11, 30, 66]], [0.75, [8, 15, 40]], [1, [4, 6, 18]]
];
const SKY = [[0, [132, 203, 228]], [1, [236, 248, 250]]];
// 3x5 bitmap digits, one number per row
const GLYPH = {
  0: [7, 5, 5, 5, 7], 1: [2, 6, 2, 2, 7], 2: [7, 1, 7, 4, 7], 3: [7, 1, 7, 1, 7], 4: [5, 5, 7, 1, 1],
  5: [7, 4, 7, 1, 7], 6: [7, 4, 7, 5, 7], 7: [7, 1, 1, 2, 2], 8: [7, 5, 7, 5, 7], 9: [7, 5, 7, 1, 7]
};

function ramp(stops, t) {
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const k = Math.max(0, (t - t0) / (t1 - t0));
      return c0.map((v, j) => Math.round(v + (c1[j] - v) * k));
    }
  }
  return stops[stops.length - 1][1];
}
const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
const hash = (n) => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

export function initOceanCanvas(canvas) {
  if (!canvas) return { setDepth() {}, setScene() {}, setDiver() {}, react() {} };
  const ctx = canvas.getContext('2d');
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  let W = 0;
  let H = 0;
  let S = 3;
  let scene = 'home';
  let diverId = 'chibi-krill';
  let target = 0;
  let depth = 0;
  let max = 7000;
  let cam = null;
  let mood = null; // 'plunge' | 'miss'
  let moodAt = 0;
  let t = 0;
  let last = performance.now();
  const bubbles = [];

  function resize() {
    S = window.innerWidth < 640 ? 2 : 3;
    W = Math.ceil(window.innerWidth / S);
    H = Math.ceil(window.innerHeight / S);
    canvas.width = W;
    canvas.height = H;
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

  function cloud(x, y, seed) {
    const cols = 9 + Math.floor(hash(seed) * 6);
    for (let i = 0; i < cols; i++) {
      const arch = Math.sin((i / (cols - 1)) * Math.PI);
      const h = Math.round(2 + arch * 9 + hash(seed + i) * 4);
      px(x + i * 6, y - h, 6, h, '#fdffff');
      px(x + i * 6, y, 6, 2 + Math.round(hash(seed + i * 3) * 2), '#d3edf4');
    }
  }

  function drawSky(sea) {
    for (let y = 0; y < Math.min(H, sea + 4); y += 6) {
      px(0, y, W, 6, rgb(ramp(SKY, 1 - Math.min(1, Math.max(0, (sea - y) / (H * 0.6))))));
    }
    const sx = W * 0.82;
    const sy = sea - H * 0.46;
    for (const [r, c] of [[27, 'rgba(255,236,170,.25)'], [21, 'rgba(255,230,150,.35)'], [15, '#ffe28a']]) {
      for (let y = -r; y < r; y += 3) {
        const w = Math.round(Math.sqrt(r * r - (y + 1.5) * (y + 1.5)) / 3) * 3;
        px(sx - w, sy + y, w * 2, 3, c);
      }
    }
    const drift = (k, speed) => ((k * W + t * speed) % (W + 160)) - 100;
    cloud(drift(0.35, 1.6), sea - H * 0.42, 3);
    cloud(drift(0.8, 2.2), sea - H * 0.33, 17);
    cloud(drift(1.15, 1.2), sea - H * 0.2, 29);
    // Mt. Fuji on the horizon
    const fx = Math.round(W * 0.7);
    for (let i = 0; i < 46; i += 2) {
      const w = 10 + Math.round(Math.pow(i / 46, 1.4) * 80);
      px(fx - w, sea - 46 + i, w * 2, 2, i < 10 + hash(i) * 5 ? '#f7fcff' : '#b4d2e2');
    }
  }

  function drawBoat(x, y) {
    px(x, y - 4, 26, 4, '#14233f');
    px(x - 3, y - 5, 4, 3, '#14233f');
    px(x + 2, y, 21, 2, '#14233f');
    px(x + 7, y - 9, 11, 5, '#1d3154');
    px(x + 9, y - 8, 3, 3, '#8fd6ea');
    px(x + 14, y - 8, 2, 3, '#8fd6ea');
    px(x + 11, y - 20, 1, 11, '#14233f');
    px(x + 4, y - 20 + (Math.sin(t * 4) > 0 ? 1 : 0), 7, 5, '#ff5c8a');
  }

  function drawTorii(x, y) {
    const c = '#e0413f';
    px(x, y - 30, 4, 34, c);
    px(x + 24, y - 30, 4, 34, c);
    px(x - 4, y - 25, 36, 3, c);
    px(x - 8, y - 33, 44, 4, c);
    px(x - 10, y - 36, 48, 3, '#2a1b33');
    px(x - 11, y - 37, 4, 2, '#2a1b33');
    px(x + 35, y - 37, 4, 2, '#2a1b33');
  }

  function drawSea(sea) {
    for (let y = sea < 0 ? sea % 8 : sea; y < H; y += 8) {
      px(0, y, W, 8, rgb(ramp(STOPS, Math.max(0, (y - sea) / DEPTH_PX))));
    }
    if (sea > -10 && sea < H) {
      for (let x = 0; x < W; x += 2) {
        const h = Math.round(Math.sin(x * 0.035 + t * 1.1) * 1.6 + Math.sin(x * 0.013 - t * 0.7) * 1.6);
        px(x, sea - 3 + h, 2, 8 - h, '#24689a');
        px(x, sea - 3 + h, 2, 1, '#8fd6ea');
      }
    }
    if (sea > -H) {
      for (let i = 0; i < 5; i++) {
        const x0 = W * (0.08 + i * 0.2) + Math.sin(t * 0.3 + i) * 8;
        for (let j = 0; j < 26; j++) {
          px(x0 - j * 2.5, sea + 6 + j * 6, 12 + j, 6, `rgba(160,220,245,${0.06 * (1 - j / 26)})`);
        }
      }
    }
  }

  // Fish, jellies and the trench floor sit at fixed depths, so you pass them on the way down.
  function drawLife(camY) {
    const to = Math.ceil((camY + H) / 34);
    for (let row = Math.max(1, Math.floor(camY / 34) - 1); row <= to; row++) {
      const deep = (row * 34) / DEPTH_PX;
      if (deep > 1.1) break;
      const n = 1 + Math.floor(hash(row * 7) * 3);
      for (let i = 0; i < n; i++) {
        const s = row * 31 + i;
        const dir = hash(s) > 0.5 ? 1 : -1;
        const span = W + 40;
        const x = ((((hash(s + 1) * W + dir * t * (4 + hash(s + 2) * 7)) % span) + span) % span) - 20;
        const y = row * 34 + hash(s + 3) * 24 - camY;
        if (deep > 0.45 && hash(s + 4) > 0.5) {
          ctx.globalAlpha = 0.4 + Math.sin(t * 1.5 + s) * 0.2;
          ctx.drawImage(getSprite('abyssal-jelly', deep > 0.75 ? '#59e3ff' : '#6d5bd0'), Math.round(x), Math.round(y + Math.sin(t + s) * 5));
          ctx.globalAlpha = 1;
        } else {
          const b = hash(s + 5) > 0.7 ? 2 : 1;
          const c = deep > 0.5 ? '#02040d' : '#081a33';
          px(x, y, 8 * b, 2 * b, c);
          px(x + 2 * b, y - b, 4 * b, 4 * b, c);
          px(x + (dir > 0 ? -b : 8 * b), y - b, b, 4 * b, c);
        }
      }
    }
    for (let i = 0; i < 46; i++) {
      const wy = (((hash(i) * 400 - camY * (0.6 + hash(i + 9) * 0.4) - t * 3) % H) + H) % H;
      if (wy + camY < 6) continue;
      px(hash(i + 2) * W, wy, 1, 1, `rgba(170,225,245,${0.12 + 0.2 * hash(i + 4)})`);
    }
    const fy = DEPTH_PX + H * 0.66 - camY;
    if (fy < H + 12) for (let x = 0; x < W; x += 6) px(x, fy - hash(x) * 10, 6, H, '#010207');
  }

  function drawRuler(sea) {
    if (scene !== 'dive') return;
    for (let m = 0; m <= max; m += 100) {
      const y = sea + H * 0.42 + (m / max) * DEPTH_PX;
      if (y < -5 || y > H + 5) continue;
      const major = m % 500 === 0;
      px(W - (major ? 9 : 4), y, major ? 9 : 4, 1, 'rgba(190,225,240,.5)');
      if (major) number(m, W - 12 - String(m).length * 4, y - 2, 'rgba(190,225,240,.65)');
    }
  }

  function drawDiver(camY, vel, dt) {
    if (scene !== 'dive') return;
    const spr = getSprite(diverId);
    const age = performance.now() - moodAt;
    let x = W / 2;
    let y = H * 0.42 + (depth / max) * DEPTH_PX - camY + Math.sin(t * 2.2) * 2 + H * 0.04;
    let rot = Math.sin(t * 1.4) * 0.06;
    if (mood === 'miss' && age < 500 && !calm.matches) x += Math.sin(age / 22) * 4 * (1 - age / 500);
    if (mood === 'plunge' && age < 900 && !calm.matches) {
      rot = (age / 900) * Math.PI * 4; // two celebratory flips on the way down
      y -= Math.sin((age / 900) * Math.PI) * 10;
    }
    // Headlamp glow, stronger in dark water
    const dark = Math.min(1, (depth / max) * 1.6);
    for (const [r, a] of [[34, 0.04], [22, 0.06], [14, 0.08]]) {
      for (let j = -r; j < r; j += 2) {
        const w = Math.round(Math.sqrt(r * r - j * j));
        px(Math.round(x) - w, Math.round(y) + j, w * 2, 2, `rgba(255,110,150,${a * (0.4 + dark)})`);
      }
    }
    const rate = vel > 1 ? Math.min(6, vel / 2) : Math.random() < dt * 1.5 ? 1 : 0;
    for (let i = 0; i < rate; i++) {
      bubbles.push({ x: x + (Math.random() - 0.5) * 16, y: y + camY, r: Math.random() < 0.3 ? 3 : 2, life: 1.8 });
    }
    ctx.save();
    ctx.translate(Math.round(x), Math.round(y));
    ctx.rotate(rot);
    ctx.drawImage(spr, -spr.width, -spr.height, spr.width * 2, spr.height * 2);
    ctx.restore();
  }

  function drawBubbles(camY, dt) {
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const b = bubbles[i];
      b.y -= 26 * dt;
      b.x += Math.sin(t * 5 + i) * 0.2;
      b.life -= dt;
      if (b.life <= 0 || b.y < 2) {
        bubbles.splice(i, 1);
        continue;
      }
      ctx.strokeStyle = `rgba(190,235,250,${Math.min(0.8, b.life)})`;
      ctx.strokeRect(Math.round(b.x) + 0.5, Math.round(b.y - camY) + 0.5, b.r, b.r);
    }
    if (bubbles.length > 240) bubbles.splice(0, bubbles.length - 240);
  }

  function frame(now) {
    const dt = Math.min(0.2, Math.max(0, now - last) / 1000);
    last = now;
    if (!calm.matches) t += dt;
    const follow = (speed) => (calm.matches ? 1 : 1 - Math.exp(-dt * speed));
    depth += (target - depth) * follow(2.6);

    const diveY = -H * 0.2 + (depth / max) * DEPTH_PX;
    const scroll = window.scrollY / S;
    const want =
      scene === 'home' ? -H * 0.6 + scroll : diveY + (scene === 'page' ? H * 0.3 + scroll * 0.25 : 0);
    if (cam === null) cam = want;
    const prev = cam;
    cam += (want - cam) * follow(scene === 'home' ? 9 : 4);

    const camY = Math.round(cam);
    const sea = -camY;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, W, H);
    if (sea > -8) drawSky(sea);
    if (sea > -10 && sea < H + 60) drawTorii(W * 0.1, sea + 2);
    drawSea(sea);
    drawLife(camY);
    if (sea > -10 && sea < H + 30) drawBoat(W * 0.26, sea - 1 + Math.sin(t * 1.3) * 1.5);
    drawRuler(sea);
    drawBubbles(camY, dt);
    drawDiver(camY, Math.abs(cam - prev), dt);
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
