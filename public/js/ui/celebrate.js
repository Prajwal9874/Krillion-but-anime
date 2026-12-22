/**
 * Full-screen "correct answer" celebration. Bigger tiers get a bigger show.
 */
import { spriteUrl } from './sprites.js';

const SHOW = {
  plankton: { kana: '虫の呼吸', call: 'Shinobu', bits: 26, ms: 1400, shake: 0, shape: 'wing' },
  'too-clever': { kana: '音の呼吸', call: 'Tengen: too clever!', bits: 30, ms: 1500, shake: 3, shape: 'spark' },
  schooler: { kana: '恋の呼吸', call: 'Mitsuri!', bits: 44, ms: 1600, shake: 2, shape: 'heart' },
  rare: { kana: '炎の呼吸', call: 'Rengoku!', bits: 80, ms: 1800, shake: 5, shape: 'flame' },
  'deep-cut': { kana: '風の呼吸', call: 'Sanemi!!', bits: 120, ms: 2100, shake: 8, shape: 'slash' },
  krillion: { kana: '岩の呼吸', call: 'One in an Anillion!!', bits: 190, ms: 2800, shake: 13, shape: 'rock' }
};
// Little shapes for each breathing style, as 5x5 bitmaps
const SHAPES = {
  wing: [17, 27, 14, 27, 17], spark: [4, 4, 31, 4, 4], heart: [10, 31, 31, 14, 4],
  flame: [4, 12, 14, 31, 14], slash: [1, 2, 4, 8, 16], rock: [14, 31, 31, 31, 14]
};

let stopCurrent = () => {};

export function cancelCelebration() {
  stopCurrent();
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
      <img class="fx-hero sprite" alt="" />
      <div class="fx-kana" lang="ja">${[...show.kana].map((c, i) => `<span style="--i:${i}">${c}</span>`).join('')}</div>
      <div class="fx-depth">+<span class="fx-num">0</span>m</div>
      <div class="fx-call"></div>
      <div class="fx-answer"></div>
      ${streak > 1 ? `<div class="fx-streak">${streak} in a row</div>` : ''}
    </div>`;
  layer.querySelector('.fx-hero').src = spriteUrl(tier.sprite);
  layer.querySelector('.fx-call').textContent = show.call;
  layer.querySelector('.fx-answer').textContent = answer || '';
  const num = layer.querySelector('.fx-num');

  // Shake the page content only; transforming the shell would move the fixed answer dock
  let shakeAnim = null;
  if (show.shake && !calm) {
    const s = show.shake;
    shakeAnim = document.getElementById('castle-canvas').animate(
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
  const colors = tier.id === 'krillion' ? ['#ffd23f', '#ff4d5e', '#ffffff', '#c9b68f'] : [tier.color, '#ffffff', '#ffb545'];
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
          shape: i % 2 === 0 ? SHAPES[show.shape] : null
        };
      });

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
    // Two rings made of square pixels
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
      b.vy = b.vy * (1 - 2.2 * dt) + (b.shape ? -30 : 40) * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      ctx.fillStyle = b.c;
      if (b.shape) {
        b.shape.forEach((row, j) => {
          for (let i = 0; i < 5; i++) if (row & (16 >> i)) ctx.fillRect(Math.round(b.x) + i, Math.round(b.y) + j, 1, 1);
        });
      } else ctx.fillRect(Math.round(b.x), Math.round(b.y), b.r, b.r);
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
