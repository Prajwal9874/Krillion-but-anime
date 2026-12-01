/**
 * Ambient underwater bubble & bioluminescence canvas backdrop.
 */

export function initOceanCanvas(canvas) {
  if (!canvas) return { setDepth: () => {} };
  const ctx = canvas.getContext('2d');
  let width = 0;
  let height = 0;
  let targetDepthRatio = 0;
  let currentDepthRatio = 0;

  const bubbles = Array.from({ length: 42 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 1.5 + Math.random() * 4.5,
    speed: 0.0004 + Math.random() * 0.0011,
    drift: Math.random() * Math.PI * 2,
    alpha: 0.14 + Math.random() * 0.28
  }));

  const motes = Array.from({ length: 28 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 1.2 + Math.random() * 2.8,
    vx: (Math.random() - 0.5) * 0.0003,
    vy: (Math.random() - 0.5) * 0.0003,
    hue: Math.random() > 0.5 ? 190 : 300,
    phase: Math.random() * Math.PI * 2
  }));

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  resize();
  window.addEventListener('resize', resize);

  let tick = 0;
  function frame() {
    tick += 0.016;
    currentDepthRatio += (targetDepthRatio - currentDepthRatio) * 0.04;

    ctx.clearRect(0, 0, width, height);

    // Subtle sunlit caustic rays near top when shallow
    const rayAlpha = Math.max(0, (1 - currentDepthRatio * 1.4) * 0.08);
    if (rayAlpha > 0.005) {
      ctx.save();
      for (let i = 0; i < 4; i++) {
        const x0 = width * (0.15 + i * 0.24) + Math.sin(tick * 0.3 + i) * 35;
        const grad = ctx.createLinearGradient(x0, 0, x0 + 110, height * 0.65);
        grad.addColorStop(0, `rgba(125, 211, 252, ${rayAlpha})`);
        grad.addColorStop(1, 'rgba(125, 211, 252, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(x0 - 40, 0);
        ctx.lineTo(x0 + 60, 0);
        ctx.lineTo(x0 + 210, height * 0.65);
        ctx.lineTo(x0 - 10, height * 0.65);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // Rising bubbles
    for (const b of bubbles) {
      b.y -= b.speed;
      if (b.y < -0.04) {
        b.y = 1.04;
        b.x = Math.random();
      }
      const px = b.x * width + Math.sin(tick * 1.3 + b.drift) * 12;
      const py = b.y * height;

      ctx.beginPath();
      ctx.arc(px, py, b.r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(186, 230, 253, ${b.alpha})`;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(px - b.r * 0.3, py - b.r * 0.3, b.r * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 255, 255, ${b.alpha * 0.8})`;
      ctx.fill();
    }

    // Bioluminescent abyssal particles (stronger at deeper depths)
    const bioStrength = 0.25 + currentDepthRatio * 0.75;
    for (const m of motes) {
      m.x = (m.x + m.vx + 1) % 1;
      m.y = (m.y + m.vy + 1) % 1;
      const pulse = 0.4 + 0.6 * Math.sin(tick * 2 + m.phase);
      const px = m.x * width;
      const py = m.y * height;
      const alpha = bioStrength * pulse * 0.45;
      ctx.beginPath();
      ctx.arc(px, py, m.r, 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${m.hue}, 95%, 72%, ${alpha})`;
      ctx.shadowBlur = 10;
      ctx.shadowColor = `hsla(${m.hue}, 95%, 65%, ${alpha})`;
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);

  return {
    setDepth(totalDepth, maxDepth = 7000) {
      targetDepthRatio = Math.max(0, Math.min(1, totalDepth / Math.max(1, maxDepth)));
    }
  };
}
