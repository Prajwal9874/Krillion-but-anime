/**
 * Full-screen "correct answer" celebration. Bigger tiers get a bigger show.
 */
import { getSprite } from './sprites.js';

const SHOW = {
  plankton: { kana: 'ポチャン', call: 'Plankton', bits: 26, ms: 1300, visit: null, shake: 0 },
  'too-clever': { kana: 'ズコー', call: 'Too clever!', bits: 20, ms: 1300, visit: null, shake: 3 },
  schooler: { kana: 'スイスイ', call: 'Schooler!', bits: 44, ms: 1500, visit: 'school', shake: 2 },
  rare: { kana: 'キラキラ', call: 'Rare!', bits: 70, ms: 1700, visit: 'jellies', shake: 4 },
  'deep-cut': { kana: 'ゴゴゴゴ', call: 'Deep cut!!', bits: 110, ms: 2000, visit: 'octo', shake: 7 },
  krillion: { kana: 'ドドドドン', call: 'One in an Anikrillion!!', bits: 190, ms: 2700, visit: 'leviathan', shake: 12 }
};

let stopCurrent = () => {};

export function cancelCelebration() {
  stopCurrent();
}

function makeVisitors(kind, W, H) {
  const v = (sprite, x, y, vx, vy, k) => ({ sprite, x, y, vx, vy, k });
  if (kind === 'school') {
    return Array.from({ length: 12 }, (_, i) =>
      v('golden-koi', W + 10 + (i % 6) * 22 + Math.random() * 10, H * 0.35 + Math.floor(i / 6) * 46 + Math.random() * 46, -W * 0.95, 0, 1)
    );
  }
  if (kind === 'jellies') {
    return Array.from({ length: 9 }, (_, i) =>
      v('abyssal-jelly', W * ((i + 0.3) / 9), H + 10 + Math.random() * 60, 0, -H * 0.85, i % 3 ? 1 : 2)
    );
  }
  if (kind === 'octo') return [v('mecha-octo', W / 2 - 49, H, 0, -H * 0.62, 7)];
  if (kind === 'leviathan') return [v('leviathan', W, H * 0.5, -W * 0.8, 0, 11)];
  return [];
}

export function celebrate({ tier, depth, answer, streak = 0 }) {
  stopCurrent();
  const show = SHOW[tier.id];
  if (!show) return 0;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const layer = document.getElementById('fx-layer');
  const big = tier.id === 'deep-cut' || tier.id === 'krillion';
  layer.style.setProperty('--fx', tier.color);
  layer.className = `fx-layer on fx-${tier.id}`;
  layer.innerHTML = `
    ${calm ? '' : '<div class="fx-flash"></div>'}
    ${big && !calm ? '<div class="fx-lines"></div>' : ''}
    <canvas class="fx-canvas"></canvas>
    <div class="fx-stamp">
      <div class="fx-kana" lang="ja">${[...show.kana].map((c, i) => `<span style="--i:${i}">${c}</span>`).join('')}</div>
      <div class="fx-depth">+<span class="fx-num">0</span>m</div>
      <div class="fx-call"></div>
      <div class="fx-answer"></div>
      ${streak > 1 ? `<div class="fx-streak">${streak} in a row</div>` : ''}
    </div>`;
  layer.querySelector('.fx-call').textContent = show.call;
  layer.querySelector('.fx-answer').textContent = answer || '';
  const num = layer.querySelector('.fx-num');

  // Shake the page content only; transforming the shell would move the fixed answer dock
  let shakeAnim = null;
  if (show.shake && !calm) {
    const s = show.shake;
    shakeAnim = document.getElementById('ocean-canvas').animate(
      [0, 1, -1, 0.7, -0.6, 0.35, -0.2, 0].map((k, i) => ({
        transform: `translate(${k * s}px, ${(i % 2 ? -k : k) * s * 0.7}px) scale(1.03)`
      })),
      { duration: 450 }
    );
  }

  const cv = layer.querySelector('canvas');
  const S = window.innerWidth < 640 ? 2 : 3;
  const W = (cv.width = Math.ceil(window.innerWidth / S));
  const H = (cv.height = Math.ceil(window.innerHeight / S));
  const ctx = cv.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const colors = tier.id === 'krillion' ? ['#ffd23f', '#ff5c8a', '#4de3ff', '#ffffff'] : [tier.color, '#ffffff', '#4de3ff'];
  const bits = calm
    ? []
    : Array.from({ length: show.bits }, (_, i) => {
        const a = Math.random() * Math.PI * 2;
        const speed = (0.25 + Math.random()) * (60 + show.bits * 0.7);
        return {
          x: W / 2,
          y: H * 0.36,
          vx: Math.cos(a) * speed,
          vy: Math.sin(a) * speed,
          r: 1 + Math.floor(Math.random() * 3),
          c: colors[i % colors.length],
          bubble: i % 3 === 0
        };
      });
  const visitors = calm ? [] : makeVisitors(show.visit, W, H);

  let raf = 0;
  const start = performance.now();
  let last = start;
  function frame(now) {
    const age = Math.max(0, now - start);
    const dt = Math.min(0.2, Math.max(0, now - last) / 1000);
    last = now;
    num.textContent = Math.round(depth * (calm ? 1 : 1 - Math.pow(1 - Math.min(1, age / 750), 3)));
    ctx.clearRect(0, 0, W, H);
    const fade = Math.max(0, 1 - Math.max(0, age - show.ms + 400) / 400);
    for (const v of visitors) {
      v.x += v.vx * dt;
      v.y += v.vy * dt;
      const spr = getSprite(v.sprite);
      ctx.globalAlpha = fade * (v.k > 3 ? 0.55 : 0.95);
      ctx.drawImage(spr, Math.round(v.x), Math.round(v.y + Math.sin(age / 160 + v.x / 30) * 2), spr.width * v.k, spr.height * v.k);
    }
    // Two sonar rings made of square pixels
    if (!calm) {
      ctx.fillStyle = tier.color;
      for (const delay of [0, 180]) {
        const k = (age - delay) / 800;
        if (k <= 0 || k >= 1) continue;
        ctx.globalAlpha = 1 - k;
        const r = k * Math.max(W, H) * 0.5;
        for (let i = 0; i < 72; i++) {
          const a = (i / 72) * Math.PI * 2;
          ctx.fillRect(Math.round(W / 2 + Math.cos(a) * r), Math.round(H * 0.36 + Math.sin(a) * r), 2, 2);
        }
      }
    }
    ctx.globalAlpha = fade;
    for (const b of bits) {
      b.vx *= 1 - 2.2 * dt;
      b.vy = b.vy * (1 - 2.2 * dt) + (b.bubble ? -70 : 40) * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      ctx.fillStyle = ctx.strokeStyle = b.c;
      if (b.bubble) ctx.strokeRect(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5, b.r + 1, b.r + 1);
      else ctx.fillRect(Math.round(b.x), Math.round(b.y), b.r, b.r);
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);

  const out = setTimeout(() => layer.classList.add('out'), show.ms - 250);
  const end = setTimeout(() => stopCurrent(), show.ms);
  stopCurrent = () => {
    cancelAnimationFrame(raf);
    clearTimeout(out);
    clearTimeout(end);
    shakeAnim?.cancel();
    layer.className = 'fx-layer';
    layer.innerHTML = '';
    stopCurrent = () => {};
  };
  return show.ms;
}
