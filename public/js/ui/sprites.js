/**
 * Chibi slayers, drawn in code on a 64 x 66 pixel grid.
 * x runs from -32 to 32 with 0 down the middle of the body, so a shape is mirrored by flipping its sign.
 * Ids are the old sea-creature ids, so everyone keeps the ones they unlocked.
 */
const W = 64;
const H = 66;
const AX = W / 2;
const OUTLINE = '#160a12';

// A tone is [line, shade, base, light]
const SKIN = ['#9c5846', '#eeb394', '#fdddc3', '#ffecdc'];
const TAN = ['#8a4a38', '#d99b78', '#f2c4a0', '#fbd8ba'];
const SUIT = ['#14111f', '#221e32', '#322d47', '#4a4466'];
const WHITE = ['#8d8aa6', '#cfcde0', '#f7f6fc', '#ffffff'];
const STEEL = ['#5a6480', '#a9b6cf', '#e6eefa', '#ffffff'];
const WRAP = ['#97907f', '#cfc8b6', '#f3eee0', '#ffffff'];
const LASH = '#1c1220';

const flip = (pts) => pts.map(([x, y]) => [-x, y]).reverse();

/** Drawing tools for one sprite. Shapes are masks first, so they can be shaded and patterned pixel by pixel. */
function pen(ctx) {
  const mask = (test) => {
    const m = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (test(x - AX + 0.5, y + 0.5)) m[y * W + x] = 1;
    return m;
  };
  const has = (m, x, y) => x >= 0 && y >= 0 && x < W && y < H && m[y * W + x] === 1;
  const dot = (x, y, c) => {
    ctx.fillStyle = c;
    ctx.fillRect(x, y, 1, 1);
  };
  const each = (m, fn) => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m[y * W + x]) fn(x, y);
  };
  const g = {
    poly: (pts) =>
      mask((px, py) => {
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const [xi, yi] = pts[i];
          const [xj, yj] = pts[j];
          if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
      }),
    oval: (cx, cy, rx, ry = rx) => mask((x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1),
    stroke: (pts, width) =>
      mask((px, py) =>
        pts.slice(1).some(([bx, by], i) => {
          const [ax, ay] = pts[i];
          const [dx, dy] = [bx - ax, by - ay];
          const k = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
          return Math.hypot(px - ax - dx * k, py - ay - dy * k) <= width / 2;
        })
      ),
    join: (...ms) => ms[0].map((_, i) => (ms.some((m) => m[i]) ? 1 : 0)),
    /** Line round the edge, light from the top left, shade at the bottom right. */
    fill(m, [line, shade, base, light], { edge = true, depth = 2 } = {}) {
      each(m, (x, y) => {
        const rim = !has(m, x - 1, y) || !has(m, x + 1, y) || !has(m, x, y - 1) || !has(m, x, y + 1);
        if (edge && rim) dot(x, y, line);
        else if (!has(m, x + depth, y + depth) || !has(m, x + depth, y)) dot(x, y, shade);
        else if (!has(m, x - depth, y - depth)) dot(x, y, light);
        else dot(x, y, base);
      });
    },
    /** Paints a pattern inside a shape, leaving its outline alone. */
    pattern(m, fn) {
      each(m, (x, y) => {
        if (!has(m, x - 1, y) || !has(m, x + 1, y) || !has(m, x, y - 1) || !has(m, x, y + 1)) return;
        const c = fn(x - AX, y);
        if (c) dot(x, y, c);
      });
    },
    px(x, y, w, h, c) {
      ctx.fillStyle = c;
      ctx.fillRect(x + AX, y, w, h);
    },
    /** Pixel by pixel from rows of letters; '.' is empty. */
    stamp(x, y, rows, colors, mirror = false) {
      rows.forEach((row, j) =>
        [...row].forEach((ch, i) => {
          if (colors[ch]) dot(x + AX + (mirror ? row.length - 1 - i : i), y + j, colors[ch]);
        })
      );
    }
  };
  g.shape = (pts, tone, opts) => {
    const m = g.poly(pts);
    g.fill(m, tone, opts);
    return m;
  };
  g.pair = (pts, tone, opts) => {
    const m = g.join(g.poly(pts), g.poly(flip(pts)));
    g.fill(m, tone, opts);
    return m;
  };
  g.rope = (pts, width, tone, opts) => {
    const m = g.stroke(pts, width);
    g.fill(m, tone, opts);
    return m;
  };
  /** The band of light that curves across anime hair. */
  g.shine = (m, y0, color) =>
    g.pattern(m, (x, y) => {
      const part = [[-11, -2], [1, 6], [8, 9]].find(([a, b]) => x >= a && x <= b);
      if (!part) return null;
      const top = Math.round(y0 + (x * x) / 34);
      return y === top || (y === top + 1 && x > part[0] && x < part[1]) ? color : null;
    });
  return g;
}
const mod = (n, m) => ((n % m) + m) % m;

/* ---------- Shared parts ---------- */

// Left eye as the viewer sees it. K lash, W white, D dark iris, I iris, L light iris
const EYES = {
  round: ['.KKKK.', 'KKKKKK', 'KDDDDK', 'WDDDDW', 'WDIIDW', '.IIII.', '..LL..'],
  calm: ['......', 'KKKKKK', 'KKKKKK', 'WDDDDW', 'WDIIDW', '.ILLI.', '......'],
  sharp: ['KK....', 'KKKK..', 'KKKKKK', '.WDDDK', '.WDIDW', '..ILW.', '......'],
  fierce: ['KK....', 'KKKK..', 'KWKKKK', 'KWWDWK', '.WWIWW', '..WWW.', '......'],
  wide: ['KKKKKK', 'KWWWWK', 'WWDDWW', 'WDIIDW', 'WDIIDW', 'WWLLWW', '.KKKK.'],
  blind: ['......', 'KKKKKK', 'KWWWWK', 'WWWWWW', 'WVVVVW', '.VVVV.', '......'],
  shut: ['......', '......', '......', 'K....K', 'KK..KK', '.KKKK.', '......']
};

function face(g, { skin = SKIN, eyes = 'round', iris, iris2, brow, brows, mouth = 'smile', blush = true, blink = false }) {
  g.pair([[11, 20], [15, 21], [15.5, 25], [13, 28], [11, 27]], skin);
  g.shape([[-13, 12], [13, 12], [13.5, 25], [11.5, 30], [7, 34], [3, 36], [-3, 36], [-7, 34], [-11.5, 30], [-13.5, 25]], skin);
  // Hair throws a shadow on the forehead
  g.px(-12, 13, 24, 5, skin[1]);
  const rows = EYES[blink ? 'shut' : eyes];
  [[-11, iris, false], [5, iris2 || iris, true]].forEach(([x, [D, I, L], mirror]) => {
    g.stamp(x, 21, rows, { K: LASH, W: '#ffffff', V: '#d9deea', D, I, L }, mirror);
    if (!blink && !['blind', 'fierce'].includes(eyes)) {
      g.px(x + (eyes === 'sharp' ? 3 : 2) - (mirror && eyes === 'sharp' ? 1 : 0), 23 + (eyes === 'round' ? 0 : 1), 1, eyes === 'round' ? 2 : 1, '#ffffff');
    }
  });
  if (brows) {
    const b = g.join(g.stroke(brows, 1.7), g.stroke(flip(brows), 1.7));
    g.fill(b, [brow, brow, brow, brow]);
  }
  g.px(-1, 28, 2, 1, skin[1]);
  if (blush) {
    g.px(-11, 29, 3, 1, '#f79a90');
    g.px(8, 29, 3, 1, '#f79a90');
  }
  const M = '#8f3a35';
  if (mouth === 'smile') {
    g.px(-3, 31, 1, 1, M);
    g.px(-2, 32, 4, 1, M);
    g.px(2, 31, 1, 1, M);
  } else if (mouth === 'open') {
    g.px(-3, 30, 6, 1, M);
    g.px(-3, 31, 6, 1, '#c9484a');
    g.px(-2, 32, 4, 1, '#f08a86');
    g.px(-1, 33, 2, 1, M);
  } else if (mouth === 'grin') {
    g.px(-4, 30, 8, 1, M);
    g.px(-3, 31, 6, 1, '#ffffff');
    g.px(-3, 32, 6, 1, M);
  } else if (mouth === 'smirk') {
    g.px(-3, 32, 5, 1, M);
    g.px(2, 31, 2, 1, M);
  } else if (mouth === 'flat') g.px(-2, 32, 4, 1, M);
}

function legs(g, { pants = SUIT, wrap = WRAP, sole = '#c79a63' }) {
  g.pair([[-7.5, 49], [0, 49], [-0.5, 55], [-2, 58.5], [-8, 58.5], [-9.5, 55]], pants);
  g.pair([[-7.5, 57.5], [-2, 57.5], [-2, 62.5], [-7, 62.5]], wrap);
  for (const x of [-7, 2]) {
    g.px(x + 1, 59, 3, 1, wrap[1]);
    g.px(x + 1, 61, 3, 1, wrap[1]);
  }
  g.pair([[-8, 61], [-2, 61], [-1.5, 64.5], [-9, 64.5]], ['#3a2a30', '#4c3a40', '#6b545a', '#83696e']);
  g.px(-9, 64, 7, 1, sole);
  g.px(2, 64, 7, 1, sole);
}

function torso(g, { suit = SUIT, belt = true } = {}) {
  g.shape([[-8, 35], [8, 35], [8.5, 42], [7.5, 52], [-7.5, 52], [-8.5, 42]], suit);
  // Collar, buttons, belt
  g.px(-3, 36, 6, 2, suit[3]);
  g.px(-1, 37, 2, 12, suit[1]);
  for (const y of [40, 44]) g.px(0, y, 1, 1, '#ffd766');
  if (belt) {
    g.px(-7, 48, 14, 2, '#f4efe2');
    g.px(-7, 50, 14, 1, '#b9b09c');
    g.px(-2, 48, 4, 3, '#d8b45c');
    g.px(-1, 49, 2, 1, '#8a6a2c');
  }
}

const SLEEVE_L = [[-7, 35.5], [-11, 38], [-15, 45], [-16.5, 51], [-10, 52.5], [-8, 45]];
const SLEEVE_R = [[7, 35.5], [11, 37], [17, 42], [19.5, 47], [14.5, 51.5], [8, 45]];

function hands(g, skin = SKIN) {
  g.fill(g.oval(-13, 52.5, 2.6), skin);
  g.fill(g.oval(18.5, 48.5, 2.8), skin);
}

/** Open coat: two front panels and wide sleeves. Returns the mask so it can be patterned. */
function coat(g, tone, right = tone, { hem = 57 } = {}) {
  const panel = [[-8, 35], [-3.5, 35], [-4.5, 44], [-5, hem], [-12.5, hem], [-10.5, 45]];
  const a = g.poly(panel);
  const b = g.poly(flip(panel));
  const l = g.poly(SLEEVE_L);
  const r = g.poly(SLEEVE_R);
  g.fill(a, tone);
  g.fill(b, right);
  g.fill(l, tone);
  g.fill(r, right);
  return { left: [a, l], right: [b, r], all: [a, b, l, r] };
}

/** A sword held up in the right hand. */
function katana(g, blade, { guard = '#d8a840', grip = '#3a2030', width = 2.9 } = {}) {
  g.rope([[14.5, 57], [18, 49.5]], 2.8, [LASH, grip, grip, '#7a5a68']);
  g.rope([[19.5, 45.5], [29.5, 23]], width, blade, { edge: false, depth: 1 });
  g.rope([[17, 44.5], [22.5, 47]], 2.4, [guard, guard, guard, guard]);
}

/* ---------- The slayers ---------- */

const CHIBI = {
  // Tanjiro: swept-back burgundy hair, scar, hanafuda earrings, checked coat, black blade
  'chibi-krill': (g, blink) => {
    const hair = ['#2c0c14', '#4e1720', '#76262c', '#a83e3a'];
    g.shape([[-15, 27], [-18, 20], [-15, 10], [0, 6], [15, 10], [18, 20], [15, 27], [10, 31], [-10, 31]], [hair[0], hair[0], hair[1], hair[1]]);
    legs(g, {});
    torso(g);
    katana(g, ['#0d0c14', '#23222f', '#3a3a4d', '#7d7f99'], { guard: '#2a2832', grip: '#5a2430' });
    const c = coat(g, ['#0f2e2a', '#1f7a68', '#35a88e', '#58c8ab']);
    for (const m of c.all) g.pattern(m, (x, y) => ((mod(Math.floor(x / 3), 2) + mod(Math.floor(y / 3), 2)) % 2 ? '#14302c' : null));
    hands(g);
    face(g, { iris: ['#4a1420', '#9c3040', '#e07a78'], brow: '#4e1720', brows: [[-11, 19.5], [-6, 18.5]], mouth: 'smile', blink });
    g.px(4, 13, 5, 2, '#c4524a');
    g.px(5, 15, 4, 2, '#a83a3a');
    g.px(7, 17, 2, 1, '#c4524a');
    const h = g.shape([
      [-14, 27], [-16.5, 21], [-20.5, 19], [-17, 15], [-20, 9.5], [-14.5, 9.5], [-14, 4], [-8.5, 6], [-5, 1], [-0.5, 4.5], [5, 1], [7.5, 5.5],
      [13.5, 3.5], [14, 9], [20, 9], [17, 14.5], [20.5, 18.5], [16.5, 21], [14, 27],
      [12.5, 19], [10, 14], [6, 12.5], [1, 14.5], [-1, 12], [-4, 17], [-6, 13.5], [-10, 18.5], [-11, 16], [-12.5, 20]
    ], hair);
    g.shine(h, 7, '#c65a4c');
    for (const x of [-17, 14]) {
      g.px(x, 26, 3, 7, OUTLINE);
      g.px(x, 27, 3, 5, '#fff7ea');
      g.px(x, 28, 3, 2, '#e23f3f');
      g.px(x + 1, 31, 1, 1, '#2b2140');
    }
  },

  // Shinobu: pinned-up hair with purple ends, butterfly clip, wing-patterned coat, needle sword
  'shinobi-squid': (g, blink) => {
    const hair = ['#120b20', '#251738', '#3b2757', '#6a4a94'];
    // Butterfly clip behind the head
    const wing = g.pair([[8, 12], [14, 2], [21, 1], [23, 7], [19, 12], [22, 17], [18, 22], [12, 18]], ['#3a2458', '#7fd8cf', '#b9f0e6', '#ffffff']);
    g.pattern(wing, (x, y) => {
      const a = Math.abs(x + 0.5);
      if (a > 19.5 || y < 4 || y > 19) return mod(x + y, 4) === 0 ? '#ffffff' : '#4a2c70';
      return y < 10 ? '#cfa8ff' : y > 15 ? '#f0a0dc' : null;
    });
    g.shape([[-14, 27], [-16, 18], [-13, 8], [0, 4], [13, 8], [16, 18], [14, 27], [9, 31], [-9, 31]], [hair[0], hair[0], hair[1], hair[1]]);
    legs(g, { wrap: ['#6a5a90', '#b9a6dd', '#e6dcfa', '#ffffff'] });
    torso(g);
    katana(g, ['#6d5aa8', '#a993e6', '#e3d9ff', '#ffffff'], { guard: '#8fe0cf', width: 2.1 });
    const c = coat(g, ['#5a4a7a', '#d5d3ec', '#fbfaff', '#ffffff'], undefined, { hem: 58 });
    for (const m of c.all) {
      g.pattern(m, (x, y) => {
        const edge = y + Math.abs(x) * 0.25;
        if (edge > 57) return '#e58fcf';
        if (edge > 53) return '#8fe0cf';
        if (edge > 52) return '#5a4a7a';
        return edge > 46 && mod(x + Math.floor(y / 3), 4) === 0 ? '#b7addb' : null;
      });
    }
    hands(g);
    face(g, { iris: ['#5b38a8', '#8d63dc', '#cbb0ff'], brow: '#3b2757', brows: [[-10.5, 18.5], [-6, 18.5]], blink });
    const h = g.shape([
      [-12, 33], [-15.5, 28], [-16.5, 18], [-14, 9], [-7, 4], [0, 2.5], [7, 4], [14, 9], [16.5, 18], [15.5, 28], [12, 33],
      [12.5, 24], [11, 17], [9, 21.5], [6, 14.5], [3, 20], [0.5, 12], [-3, 20], [-6, 14.5], [-9, 21.5], [-11, 17], [-12.5, 24]
    ], hair);
    g.pattern(h, (x, y) => (y > 28 ? '#a77be8' : y > 25 ? '#7d55c0' : null));
    g.shine(h, 7, '#8a66b8');
  },

  // Tengen: jewelled headband, red flower round one eye, bare arms with gold rings, big cleaver
  'mecha-octo': (g, blink) => {
    const hair = ['#8a90ac', '#c3c9de', '#eef1fa', '#ffffff'];
    g.pair([[9, 14], [17, 16], [18.5, 27], [17, 36], [13, 38], [10, 30]], hair);
    legs(g, { wrap: ['#8a6420', '#cf9c34', '#f4cc5c', '#ffeaa0'] });
    torso(g);
    // Cleaver
    g.rope([[14, 57], [18, 49]], 3, [LASH, '#5a2838', '#8a3f50', '#c06a78']);
    g.shape([[17, 46], [21, 47.5], [31, 25], [30, 18], [24, 22]], ['#6a4418', '#c9882e', '#f0b948', '#ffe08a']);
    g.rope([[21, 43], [27.5, 26]], 1.2, ['#fff0b8', '#fff0b8', '#fff0b8', '#fff0b8']);
    // Bare arms
    g.shape([[-7, 36], [-11, 38], [-13.5, 45], [-15, 51], [-10.5, 52.5], [-8, 45]], TAN);
    g.shape([[7, 36], [11, 37.5], [16, 42], [19.5, 47], [16, 50.5], [9, 45]], TAN);
    for (const [x, y] of [[-13, 42], [-15, 47], [10, 40]]) {
      g.px(x, y, 5, 2, '#ffd23f');
      g.px(x, y + 2, 5, 1, '#a8741c');
    }
    hands(g, TAN);
    face(g, { skin: TAN, eyes: 'sharp', iris: ['#7a1838', '#c43a62', '#ff8aa8'], brow: '#aeb4cc', brows: [[-11, 19], [-5.5, 20]], mouth: 'smirk', blush: false, blink });
    // Flower paint
    for (const [x, y, w, h] of [[5, 28, 2, 2], [8, 29, 2, 2], [11, 27, 2, 2], [12, 24, 1, 2], [11, 20, 2, 1]]) g.px(x, y, w, h, '#e0284e');
    // Headband
    const cap = g.shape([[-15, 17], [-15, 10], [-9, 4.5], [0, 3], [9, 4.5], [15, 10], [15, 17]], hair);
    g.shine(cap, 6, '#ffffff');
    g.shape([[-16, 11.5], [0, 10], [16, 11.5], [16, 19], [0, 18], [-16, 19]], ['#4a5474', '#8f9cbc', '#c6d0e6', '#eef3ff']);
    for (const [x, c, l] of [[-12, '#2fb8e8', '#c8f4ff'], [-3, '#ff3f74', '#ffc2d4'], [7, '#2fb8e8', '#c8f4ff']]) {
      const w = x === -3 ? 6 : 5;
      g.px(x - 1, 12, w + 2, 5, '#4a5474');
      g.px(x, 12, w, 5, c);
      g.px(x + 1, 13, 2, 1, l);
    }
    for (const x of [-17, 15]) {
      for (let i = 0; i < 5; i++) g.px(x, 19 + i * 3, 2, 2, i % 2 ? '#ff6d94' : '#ffd23f');
    }
  },

  // Giyu: messy dark hair with a low ponytail, calm eyes, two-pattern coat, blue blade
  'senpai-shark': (g, blink) => {
    const hair = ['#0a0d1c', '#151b33', '#252f52', '#4a5c8c'];
    g.shape([[-9, 28], [-15, 31], [-20, 37], [-18, 38], [-21.5, 44], [-17, 43], [-16, 47], [-11, 41], [-6, 36]], hair);
    g.shape([[-15, 28], [-18, 20], [-15, 9], [0, 5], [15, 9], [18, 20], [15, 28], [10, 32], [-10, 32]], [hair[0], hair[0], hair[1], hair[1]]);
    legs(g, {});
    torso(g);
    katana(g, ['#1f4a8c', '#4a90dc', '#a8dcff', '#ffffff'], { guard: '#c9a040' });
    const c = coat(g, ['#3c0c18', '#6e1a28', '#9c2c38', '#c04a50'], ['#1c3a24', '#3a7a46', '#58a45e', '#86c67c']);
    for (const m of c.right) {
      g.pattern(m, (x, y) => {
        const a = mod(x + y, 6);
        const b = mod(x - y, 6);
        return a === 0 || b === 0 ? '#f2c14c' : mod(Math.floor((x + y) / 6), 2) ? '#d9703a' : null;
      });
    }
    hands(g);
    face(g, { eyes: 'calm', iris: ['#1c3c80', '#3f74c8', '#9cc8f8'], brow: '#151b33', brows: [[-11, 19.5], [-6, 19.5]], mouth: 'flat', blush: false, blink });
    const h = g.shape([
      [-13, 31], [-15.5, 26], [-20, 25], [-17.5, 20], [-20.5, 14], [-16, 13], [-16, 6.5], [-10, 7], [-7, 2], [-2, 4.5], [4, 1.5], [7, 5.5],
      [13.5, 4.5], [14, 10], [19.5, 11.5], [17, 16.5], [20.5, 22], [16, 23.5], [16, 28], [13, 31],
      [12.5, 22], [10, 16], [9.5, 23], [5, 15.5], [2, 22.5], [0, 16], [-4, 23.5], [-5.5, 16], [-9, 22], [-10.5, 17], [-12.5, 24]
    ], hair);
    g.shine(h, 8, '#6a82b8');
  },

  // Mitsuri: pink braids fading to green, white coat, green stockings, ribbon sword
  'kawaii-puffer': (g, blink) => {
    const hair = ['#a83a74', '#ee74ac', '#ffa3cc', '#ffd2e6'];
    const fade = (m) => g.pattern(m, (x, y) => (y > 47 ? '#8fd45e' : y > 42 ? '#c6e07a' : y > 39 ? '#f3c7b0' : null));
    g.shape([[-15, 28], [-17.5, 18], [-14, 8], [0, 4], [14, 8], [17.5, 18], [15, 28], [10, 32], [-10, 32]], [hair[0], hair[0], hair[1], hair[1]]);
    const socks = ['#2c7040', '#4fae5c', '#79d47c', '#aef0a4'];
    legs(g, { pants: SKIN, wrap: socks });
    g.pair([[-8, 54], [-1.5, 54], [-2, 63], [-7.5, 63]], socks);
    torso(g);
    g.shape([[-8, 50], [8, 50], [11, 56], [-11, 56]], SUIT);
    for (let x = -8; x <= 8; x += 4) g.px(x, 52, 1, 3, SUIT[0]);
    // Ribbon sword
    g.rope([[14.5, 57], [18, 49.5]], 2.8, [LASH, '#c8447c', '#f07aa8', '#ffc0d8']);
    g.rope([[19.5, 46], [23, 41], [29, 40], [28, 34], [22.5, 32], [24, 26], [30, 25]], 2.4, ['#c04884', '#f07ab0', '#ffb8d8', '#ffe6f1'], { edge: false, depth: 1 });
    g.rope([[17, 44.5], [22.5, 47]], 2.4, ['#7fcf6a', '#7fcf6a', '#7fcf6a', '#7fcf6a']);
    coat(g, WHITE, undefined, { hem: 58 });
    hands(g);
    face(g, { iris: ['#1f7a44', '#4cc070', '#b4f4b0'], brow: '#d05a94', brows: [[-10.5, 19], [-6, 18]], mouth: 'open', blink });
    g.px(-9, 30, 1, 1, '#8a4636');
    g.px(8, 30, 1, 1, '#8a4636');
    // Braids in front of the shoulders
    for (const s of [-1, 1]) {
      const bits = [[13.5, 30, 3.4], [15, 35, 3.6], [15.5, 40, 3.5], [15, 45, 3.2], [14, 49.5, 2.8]];
      for (const [x, y, r] of bits) {
        const m = g.oval(x * s, y, r);
        g.fill(m, hair);
        fade(m);
      }
      const tip = g.poly([[11.5 * s, 51], [15.5 * s, 51], [14 * s, 57], [11 * s, 55]].sort(() => 0));
      g.fill(tip, ['#3f8a34', '#6fc04c', '#9be06a', '#c8f49c']);
    }
    const h = g.shape([
      [-13, 32], [-16, 27], [-17.5, 18], [-14.5, 9], [-8, 4], [0, 2.5], [8, 4], [14.5, 9], [17.5, 18], [16, 27], [13, 32],
      [12.5, 23], [11, 18], [8.5, 21], [5, 21.5], [4, 17], [2.5, 21.5], [-3.5, 21.5], [-4.5, 17], [-6, 21.5], [-9.5, 20.5], [-11, 18], [-12.5, 23]
    ], hair);
    g.shine(h, 7, '#fff0f7');
  },

  // Rengoku: flame hair with red tips, wide eyes and forked brows, flame-hem cape, burning blade
  'golden-koi': (g, blink) => {
    const hair = ['#a85a10', '#f0a020', '#ffcb3c', '#fff08c'];
    const tips = (m) =>
      g.pattern(m, (x, y) => {
        const d = Math.abs(x) * 0.75 + y * 0.8;
        return d > 35.5 ? '#e23a24' : d > 32.5 ? '#ff7a2c' : null;
      });
    const back = g.shape([
      [-10, 34], [-13, 40], [-15, 36], [-20, 40], [-19, 34], [-24, 34], [-20.5, 28], [-24, 24], [-19, 21], [-15, 8], [0, 4], [15, 8], [19, 21],
      [24, 24], [20.5, 28], [24, 34], [19, 34], [20, 40], [15, 36], [13, 40], [10, 34]
    ], hair);
    tips(back);
    const cape = g.shape([[-9, 35], [9, 35], [16, 48], [19, 60], [-19, 60], [-16, 48]], ['#9a8a70', '#d8ccb0', '#efe6d0', '#fff8e8']);
    const flames = (x, y) => {
      const d = y - 60 + [5, 8, 6, 9, 7, 4][mod(x, 6)];
      return d > 4 ? '#ffb43c' : d > 2 ? '#ff7030' : d > 0 ? '#e23a24' : null;
    };
    g.pattern(cape, flames);
    legs(g, { wrap: ['#8a2c1c', '#d8482c', '#ff7a48', '#ffb088'] });
    torso(g);
    katana(g, ['#a82818', '#f0582c', '#ffc04c', '#fff4b0'], { guard: '#e23a24', width: 3.2 });
    const c = coat(g, ['#9a8a70', '#e4dac2', '#fff9ec', '#ffffff'], undefined, { hem: 58 });
    for (const m of c.all) g.pattern(m, (x, y) => flames(x, y + (y < 53 ? 6 : 2)));
    hands(g);
    face(g, { eyes: 'wide', iris: ['#b82c1c', '#f7a823', '#ffe27a'], brow: '#a8300f', brows: [[-13, 16.5], [-9, 19], [-5, 19]], mouth: 'open', blush: false, blink });
    const h = g.shape([
      [-13, 32], [-16, 27], [-20, 27], [-18, 21], [-20.5, 15], [-16, 14], [-19, 4], [-12, 7.5], [-10, 1], [-6, 6], [0, 4], [6, 6], [10, 1], [12, 7.5],
      [19, 4], [16, 14], [20.5, 15], [18, 21], [20, 27], [16, 27], [13, 32],
      [12.5, 22], [11, 15], [9, 18.5], [6, 12.5], [3, 17], [0, 11.5], [-3, 17], [-6, 12.5], [-9, 18.5], [-11, 15], [-12.5, 22]
    ], hair);
    g.pattern(h, (x, y) => (Math.abs(x) > 14 && y > 22 ? '#ff7a2c' : null));
    g.shine(h, 8, '#fffbd0');
  },

  // Muichiro: long hair fading to mint, sleepy eyes, oversized sleeves, pale misty blade
  'abyssal-jelly': (g, blink) => {
    const hair = ['#0a1018', '#16202c', '#263442', '#4c6478'];
    const mint = (m) => g.pattern(m, (x, y) => (y > 42 ? '#8ff0e4' : y > 36 ? '#4fc4bc' : y > 33 ? '#2f7f86' : null));
    mint(g.shape([
      [-15, 24], [-17, 12], [0, 5], [17, 12], [15, 24], [19, 36], [22, 47], [18, 46], [17, 53], [13, 46], [9, 44], [-9, 44], [-13, 46], [-17, 53], [-18, 46], [-22, 47], [-19, 36]
    ], hair));
    const suit = ['#1a1626', '#2c263e', '#423a58', '#5e5478'];
    legs(g, { pants: suit });
    torso(g, { suit });
    katana(g, ['#5a7f94', '#a4ccd8', '#e8fbff', '#ffffff'], { guard: '#7fd8d0' });
    g.shape([[-7, 35.5], [-11, 38], [-16, 45], [-19, 54], [-9.5, 55], [-7.5, 45]], suit);
    g.shape([[7, 35.5], [11, 37], [18, 42], [22, 49], [14, 54], [8, 46]], suit);
    g.fill(g.oval(18.5, 48.5, 2.4), SKIN);
    face(g, { eyes: 'calm', iris: ['#2f8f98', '#6fd6d4', '#c8fff6'], brow: '#263442', brows: [[-10.5, 18.5], [-6, 19]], mouth: 'flat', blink });
    const locks = g.pair([[11, 22], [16.5, 20], [18, 32], [17.5, 44], [14.5, 48], [13, 38]], hair);
    mint(locks);
    const h = g.shape([
      [-13, 30], [-16.5, 27], [-17.5, 17], [-14.5, 8], [-7, 3.5], [0, 2.5], [7, 3.5], [14.5, 8], [17.5, 17], [16.5, 27], [13, 30],
      [12.5, 22], [10.5, 17], [8.5, 22.5], [6, 16], [3, 22], [1, 13], [-2, 21.5], [-5, 16], [-8, 23], [-10.5, 17], [-12.5, 22]
    ], hair);
    g.shine(h, 7, '#7ea0b4');
  },

  // Gyomei: cropped spikes, blind tearful eyes, forehead scar, prayer beads, axe and chain
  leviathan: (g, blink) => {
    const hair = ['#0c0a12', '#1a1722', '#2c2838', '#4e4860'];
    legs(g, { wrap: ['#4a5030', '#7c8650', '#a8b274', '#ccd49c'] });
    torso(g);
    // Double axe
    g.rope([[13, 60], [21, 40], [28, 21]], 2.6, [LASH, '#5c3a24', '#8a5a34', '#b98850']);
    g.shape([[24.5, 32], [20, 34], [16, 30], [16, 23], [20, 19], [27, 24]], STEEL);
    g.shape([[24.5, 31], [28, 36], [31.8, 34], [31.8, 24], [29, 21], [27, 24.5]], STEEL);
    g.rope([[24, 33], [27.5, 23]], 2, ['#8a5a34', '#8a5a34', '#8a5a34', '#8a5a34']);
    const c = coat(g, ['#2f3a20', '#5a6a3c', '#7d8f56', '#a3b478'], undefined, { hem: 58 });
    for (const m of c.all) g.pattern(m, (x, y) => (mod(x, 4) === 1 && mod(y, 5) < 3 && mod(x + y, 3) ? '#46542c' : null));
    hands(g, TAN);
    face(g, { skin: TAN, eyes: 'blind', iris: ['#ffffff', '#ffffff', '#ffffff'], brow: '#1a1722', brows: [[-12, 19], [-8.5, 18.5], [-5, 20.5]], mouth: 'flat', blush: false, blink });
    g.px(-9, 28, 2, 5, '#8fd4ff');
    g.px(7, 28, 2, 5, '#8fd4ff');
    g.px(-9, 28, 1, 5, '#e4f6ff');
    g.px(7, 28, 1, 5, '#e4f6ff');
    const h = g.shape([
      [-14, 25], [-16, 18], [-19, 14], [-15.5, 12], [-17, 6], [-12, 7.5], [-10.5, 2.5], [-6, 5.5], [-3, 1], [0.5, 4.5], [5, 1.5], [7, 5.5],
      [12, 3.5], [12.5, 8.5], [17.5, 8], [15.5, 13], [19, 16], [16, 19], [14, 25],
      [12.5, 17], [10, 12], [7, 14], [4, 11], [0, 13], [-4, 11], [-7, 14], [-10, 12], [-12.5, 17]
    ], hair);
    g.shine(h, 7, '#6c6484');
    g.px(-9, 15, 18, 1, '#a84a40');
    g.px(-7, 16, 14, 1, '#d87a66');
    // Prayer beads
    for (const [x, y] of [[-10, 37], [-8.5, 41.5], [-5, 45], [0, 46.5], [5, 45], [8.5, 41.5], [10, 37]]) {
      g.fill(g.oval(x, y, 2.7), ['#4c100e', '#8c241c', '#c8442c', '#ffa07c']);
    }
  },

  // Obanai: bandaged mouth, mismatched eyes, striped coat, white snake, wavy blade
  'nakama-turtle': (g, blink) => {
    const hair = ['#0a0910', '#17151f', '#28253a', '#4c4766'];
    g.shape([[-15, 24], [-17, 12], [0, 5], [17, 12], [15, 24], [17, 36], [12, 38], [-12, 38], [-18, 37]], [hair[0], hair[0], hair[1], hair[1]]);
    legs(g, {});
    torso(g);
    g.rope([[14.5, 57], [18, 49.5]], 2.8, [LASH, '#4a3a68', '#6a5590', '#9c86c4']);
    g.rope([[19.5, 46], [23, 42], [21.5, 38], [26, 34], [24.5, 30], [29, 25], [29.5, 21]], 2.8, ['#5a5490', '#7c6cc4', '#a898ec', '#e2dbff'], { edge: false, depth: 1 });
    g.rope([[17, 44.5], [22.5, 47]], 2.4, ['#c9a040', '#c9a040', '#c9a040', '#c9a040']);
    const c = coat(g, WHITE, undefined, { hem: 58 });
    for (const m of c.all) g.pattern(m, (x) => (mod(Math.abs(x + 0.5) - 0.5, 4) < 2 ? '#2a2636' : null));
    hands(g);
    face(g, {
      eyes: 'sharp', iris: ['#a8720c', '#f2bc2c', '#fff0a0'], iris2: ['#0f6f70', '#36c4b8', '#b4fff0'],
      brow: '#17151f', brows: [[-11, 18.5], [-6, 20]], mouth: 'none', blush: false, blink
    });
    // Bandages
    const wrap = g.shape([[-13, 28], [13, 28], [11, 31.5], [7, 34.5], [3, 36.5], [-3, 36.5], [-7, 34.5], [-11, 31.5]], WRAP);
    g.pattern(wrap, (x, y) => (mod(y * 3 + x, 10) < 1 || y === 31 ? '#c4bca8' : null));
    const h = g.shape([
      [-12, 38], [-17, 36], [-17.5, 24], [-18, 16], [-14.5, 8], [-7, 3.5], [0, 2.5], [7, 3.5], [14.5, 8], [18, 16], [17.5, 24], [16, 32], [12.5, 33],
      [12.5, 23], [10.5, 17], [8, 22], [5.5, 16.5], [3, 23], [1, 14], [-3, 22], [-5, 17], [-7, 23], [-10, 18], [-12, 25]
    ], hair);
    g.shine(h, 7, '#6e6890');
    // Kaburamaru
    const snake = ['#8a86a8', '#cfcce4', '#f8f7ff', '#ffffff'];
    g.rope([[-13, 40], [-8, 42.5], [0, 43], [8, 41.5], [13, 38]], 4.4, snake);
    g.shape([[10, 36], [13, 33], [18, 33.5], [22, 37], [21, 39.5], [15, 41], [11, 40]], snake);
    g.px(16, 35, 2, 2, '#e0283c');
    g.px(16, 35, 1, 1, '#ffb0b8');
    g.px(22, 38, 2, 1, '#ff5c74');
    g.px(24, 37, 1, 1, '#ff5c74');
    g.px(24, 39, 1, 1, '#ff5c74');
  },

  // Sanemi: wild white hair, scars, wide angry eyes, open shirt, green wind blade
  'evil-krill': (g, blink) => {
    const hair = ['#7f86a2', '#bcc4d8', '#eaeef8', '#ffffff'];
    g.shape([[-15, 27], [-18, 19], [-15, 9], [0, 5], [15, 9], [18, 19], [15, 27], [10, 31], [-10, 31]], [hair[0], hair[0], hair[1], hair[1]]);
    legs(g, {});
    torso(g);
    // Open shirt with scars
    g.shape([[-5.5, 34], [5.5, 34], [4.5, 42], [1, 48.5], [-1, 48.5], [-4.5, 42]], TAN);
    g.px(-3, 38, 5, 1, '#b4503f');
    g.px(0, 41, 3, 1, '#b4503f');
    g.px(-2, 44, 3, 1, '#b4503f');
    katana(g, ['#1c6a44', '#46b878', '#a8f4c0', '#ffffff'], { guard: '#5a7a68' });
    coat(g, WHITE, undefined, { hem: 58 });
    hands(g, TAN);
    face(g, { skin: TAN, eyes: 'fierce', iris: ['#3a2450', '#6a4a8a', '#a88ac8'], brow: '#8f96b0', brows: [[-12, 17.5], [-5, 20.5]], mouth: 'grin', blush: false, blink });
    for (const [x, y, w] of [[-12, 29, 5], [-10, 30, 2], [3, 14, 7], [6, 15, 5], [8, 28, 4], [10, 29, 2]]) g.px(x, y, w, 1, '#b4503f');
    const h = g.shape([
      [-14, 26], [-17, 23], [-22, 23], [-18, 17], [-23, 13], [-17.5, 11.5], [-20, 5], [-13.5, 7], [-13, 1], [-7.5, 5], [-4, 0.5], [0, 4], [5, 0.5], [7.5, 5],
      [14, 1.5], [13.5, 7], [20.5, 5.5], [17.5, 11.5], [23, 14], [18, 17.5], [21.5, 23], [16.5, 23], [14, 26],
      [12.5, 18], [11, 13.5], [8, 16], [5, 12], [2, 16.5], [-1, 11.5], [-5, 17], [-7, 13], [-10, 17.5], [-12.5, 18]
    ], hair);
    g.shine(h, 7, '#ffffff');
  }
};

/* ---------- Ready-made pictures ---------- */

const cache = new Map();

/** Returns a small canvas holding the sprite with a dark outline. `blink` draws it with its eyes shut. */
export function getSprite(id, blink = false) {
  const key = `${id}|${blink}`;
  if (cache.has(key)) return cache.get(key);
  const canvas = () => {
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    return cv;
  };
  const raw = canvas();
  (CHIBI[id] || CHIBI['chibi-krill'])(pen(raw.getContext('2d')), blink);
  const cv = canvas();
  const o = cv.getContext('2d');
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) o.drawImage(raw, dx, dy);
  o.globalCompositeOperation = 'source-in';
  o.fillStyle = OUTLINE;
  o.fillRect(0, 0, W, H);
  o.globalCompositeOperation = 'source-over';
  o.drawImage(raw, 0, 0);
  cache.set(key, cv);
  return cv;
}

// Enlarged with hard pixels first, so the browser can then fit the picture to any size without mangling them
const SCALE = 6;
const urls = new Map();
function picture(id, blink, [x, y, w, h]) {
  const key = `${id}|${blink}|${x}|${y}|${w}`;
  if (!urls.has(key)) {
    const cv = document.createElement('canvas');
    cv.width = w * SCALE;
    cv.height = h * SCALE;
    const c = cv.getContext('2d');
    c.imageSmoothingEnabled = false;
    c.drawImage(getSprite(id, blink), x, y, w, h, 0, 0, cv.width, cv.height);
    urls.set(key, cv.toDataURL());
  }
  return urls.get(key);
}

export const spriteUrl = (id, blink = false) => picture(id, blink, [0, 0, W, H]);

/** Full figure. */
export function spriteImg(id, height = 64) {
  return `<img class="sprite" src="${spriteUrl(id)}" width="${Math.round((W / H) * height)}" height="${height}" alt="" />`;
}

/** Full figure that blinks now and then. Sized by its parent. */
export function livingImg(id) {
  return `<span class="living"><img class="sprite" src="${spriteUrl(id)}" alt="" /><img class="sprite shut" src="${spriteUrl(id, true)}" alt="" /></span>`;
}

/** Just the head, for small spots where a full figure would be a smudge. */
export function faceImg(id, size = 32) {
  return `<img class="sprite face" src="${picture(id, false, [AX - 20, 0, 40, 40])}" width="${size}" height="${size}" alt="" />`;
}
