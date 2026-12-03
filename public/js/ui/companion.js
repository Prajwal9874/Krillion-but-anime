/**
 * The Hashira you earned last. It flies from the score to the answer box and hovers around it
 * while you work on the next question. Only for looks: clicks go straight through it.
 */
import { getSprite, spriteUrl } from './sprites.js';

const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
const el = document.createElement('div');
el.id = 'companion';
el.className = 'companion hidden';
el.setAttribute('aria-hidden', 'true');
el.innerHTML = '<i></i><img class="sprite" alt="" />';
document.body.appendChild(el);

let shown = null;
let x = 0;
let y = 0;
let last = performance.now();
let hop = 0;
let raf = 0;

const size = () => (window.innerWidth < 700 ? 44 : 64);

function frame(now) {
  const dt = Math.min(0.1, Math.max(0, now - last) / 1000);
  last = now;
  const dock = document.querySelector('.answer-dock');
  el.classList.toggle('hidden', !dock);
  if (dock) {
    const box = (dock.querySelector('.answer-input') || dock.querySelector('.dock-inner') || dock).getBoundingClientRect();
    const h = size();
    const w = Math.round((h * getSprite(shown).width) / getSprite(shown).height);
    // Glide along the top edge of the box and dip a little at each end
    const s = now / 1000;
    const swing = calm.matches ? 0.9 : Math.sin(s * 0.7);
    const tx = box.left + box.width / 2 + swing * (box.width / 2 - w * 0.4) - w / 2;
    const ty = box.top - h * 0.86 + (calm.matches ? 0 : Math.sin(s * 2.6) * 5 + Math.pow(Math.abs(swing), 4) * 8);
    const k = calm.matches ? 1 : 1 - Math.exp(-dt * 5);
    x += (tx - x) * k;
    y += (ty - y) * k;
    hop = Math.max(0, hop - dt * 4);
    const urgent = dock.classList.contains('urgent') && !calm.matches;
    const jx = urgent ? Math.sin(s * 40) * 2 : 0;
    const face = Math.cos(s * 0.7) < 0 && !calm.matches ? -1 : 1;
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    el.style.transform = `translate(${x + jx}px, ${y - Math.sin(hop * Math.PI) * 14}px) scaleX(${face}) rotate(${calm.matches ? 0 : Math.sin(s * 2) * 5}deg)`;
  }
  raf = requestAnimationFrame(frame);
}

let waiting = 0;

/** Show this chibi once the celebration is over. It starts where the score was, then flies down to the box. */
export function setCompanion(id, color = '#ffb545', delay = 0) {
  hideCompanion();
  waiting = setTimeout(() => show(id, color), delay);
}

function show(id, color) {
  if (shown !== id || !raf) {
    el.querySelector('img').src = spriteUrl(id);
    el.style.setProperty('--glow', color);
    x = window.innerWidth / 2 - size() / 2;
    y = window.innerHeight * 0.36;
  }
  shown = id;
  if (!raf) {
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
}

export function hideCompanion() {
  clearTimeout(waiting);
  cancelAnimationFrame(raf);
  raf = 0;
  shown = null;
  el.classList.add('hidden');
}

// A little hop for every letter typed
document.addEventListener('input', (e) => {
  if (e.target.classList?.contains('answer-input') && !calm.matches && hop === 0) hop = 1;
});
