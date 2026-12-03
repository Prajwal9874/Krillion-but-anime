/**
 * Chibi slayers, drawn in code on a 22 x 26 pixel grid.
 * Ids are the old sea-creature ids, so everyone keeps the ones they unlocked.
 */
const W = 22;
const H = 26;
const SKIN = '#f6cfae';
const SUIT = '#23202f';

function base(r, { skin = SKIN, suit = SUIT, coat, coatEdge, eyes = '#2b2140', legs = suit }) {
  // Legs and sandals
  r(8, 22, 2, 3, legs);
  r(12, 22, 2, 3, legs);
  r(7, 25, 3, 1, '#c9a06a');
  r(12, 25, 3, 1, '#c9a06a');
  // Body, arms and belt
  r(7, 16, 8, 6, suit);
  r(5, 17, 2, 4, coat || suit);
  r(15, 17, 2, 4, coat || suit);
  r(5, 21, 2, 1, skin);
  r(15, 21, 2, 1, skin);
  r(7, 20, 8, 1, '#efe9dc');
  if (coat) {
    r(6, 16, 3, 7, coat);
    r(13, 16, 3, 7, coat);
    if (coatEdge) {
      r(5, 22, 4, 1, coatEdge);
      r(13, 22, 4, 1, coatEdge);
    }
  }
  // Head
  r(5, 7, 12, 8, skin);
  r(6, 15, 10, 1, skin);
  r(4, 10, 1, 3, skin);
  r(17, 10, 1, 3, skin);
  // Eyes, cheeks, mouth
  for (const x of [7, 13]) {
    r(x, 10, 2, 3, '#ffffff');
    r(x, 10, 2, 1, '#1a1423');
    r(x, 11, 2, 2, eyes);
    r(x, 11, 1, 1, '#ffffff');
  }
  r(6, 13, 1, 1, '#f09a8a');
  r(15, 13, 1, 1, '#f09a8a');
  r(10, 14, 2, 1, '#a1503f');
}

const CHIBI = {
  // Tanjiro: checked green coat, scar, hanafuda earrings
  'chibi-krill': (r) => {
    base(r, { coat: '#2f9c84', coatEdge: '#143f38', eyes: '#8c2f3a' });
    for (const [x, y] of [[6, 16], [8, 16], [7, 18], [6, 20], [8, 20], [13, 16], [15, 16], [14, 18], [13, 20], [15, 20]]) r(x, y, 1, 2, '#12332e');
    r(4, 3, 14, 4, '#5a1c22');
    r(5, 2, 12, 2, '#7c2a2c');
    r(4, 6, 3, 4, '#5a1c22');
    r(15, 6, 3, 4, '#5a1c22');
    r(7, 7, 2, 1, '#5a1c22');
    r(13, 7, 2, 1, '#5a1c22');
    r(8, 8, 2, 2, '#b5403c');
    r(3, 13, 1, 3, '#ffffff');
    r(18, 13, 1, 3, '#ffffff');
    r(3, 14, 1, 1, '#d33b3b');
    r(18, 14, 1, 1, '#d33b3b');
  },
  // Shinobu: butterfly wings for a coat, purple tips
  'shinobi-squid': (r) => {
    base(r, { coat: '#f4f7ff', coatEdge: '#e48fd0', eyes: '#7a4fd0' });
    r(5, 18, 2, 3, '#8fe0cf');
    r(15, 18, 2, 3, '#8fe0cf');
    r(4, 3, 14, 4, '#2a1b3d');
    r(5, 2, 12, 1, '#2a1b3d');
    r(4, 7, 2, 7, '#2a1b3d');
    r(16, 7, 2, 7, '#2a1b3d');
    r(4, 12, 2, 2, '#8a5bd6');
    r(16, 12, 2, 2, '#8a5bd6');
    r(8, 7, 2, 2, '#2a1b3d');
    r(12, 7, 2, 2, '#2a1b3d');
    for (const [x, w] of [[15, 2], [19, 2]]) {
      r(x, 1, w, 2, '#d9b3ff');
      r(x, 3, w, 2, '#8fe0cf');
    }
    r(17, 1, 2, 4, '#3a2458');
  },
  // Tengen: jewelled headband, face paint
  'mecha-octo': (r) => {
    base(r, { eyes: '#b03558', skin: '#eec3a0' });
    r(5, 17, 2, 4, '#eec3a0');
    r(15, 17, 2, 4, '#eec3a0');
    r(5, 19, 2, 1, '#ffd23f');
    r(15, 19, 2, 1, '#ffd23f');
    r(4, 3, 14, 4, '#f2f2f8');
    r(5, 2, 12, 2, '#ffffff');
    r(3, 6, 2, 6, '#dfe0ee');
    r(17, 6, 2, 6, '#dfe0ee');
    r(4, 6, 14, 3, '#9fb3cc');
    for (const x of [6, 10, 14]) r(x, 6, 2, 2, x === 10 ? '#ff5c8a' : '#4de3ff');
    for (const [x, y] of [[5, 9], [6, 10], [5, 12], [6, 13], [4, 11]]) r(x, y, 1, 1, '#d6284c');
    r(3, 8, 1, 4, '#ffd23f');
    r(18, 8, 1, 4, '#ffd23f');
  },
  // Giyu: split coat, low ponytail
  'senpai-shark': (r) => {
    base(r, { coat: '#8c2330', eyes: '#2f62b5' });
    r(13, 16, 3, 7, '#3f8f52');
    r(15, 17, 2, 4, '#3f8f52');
    for (const [x, y] of [[13, 17], [15, 18], [13, 20], [15, 21]]) r(x, y, 1, 1, '#f0b24a');
    r(4, 3, 14, 4, '#141a2c');
    r(3, 4, 2, 5, '#141a2c');
    r(17, 4, 2, 5, '#141a2c');
    r(5, 2, 4, 1, '#141a2c');
    r(12, 2, 5, 1, '#141a2c');
    r(6, 7, 3, 2, '#141a2c');
    r(12, 7, 2, 2, '#141a2c');
    r(15, 7, 2, 3, '#141a2c');
    r(17, 13, 3, 3, '#141a2c');
    r(18, 16, 2, 4, '#1f2a47');
  },
  // Mitsuri: pink braids with green ends
  'kawaii-puffer': (r) => {
    base(r, { coat: '#ffffff', coatEdge: '#e9d9e4', eyes: '#58b868', legs: '#58b868' });
    r(4, 3, 14, 4, '#ff8ac2');
    r(5, 2, 12, 2, '#ffb0d6');
    r(4, 6, 3, 3, '#ff8ac2');
    r(15, 6, 3, 3, '#ff8ac2');
    r(8, 7, 6, 1, '#ff8ac2');
    for (const x of [2, 18]) {
      r(x, 8, 2, 5, '#ff8ac2');
      r(x, 13, 2, 4, '#c8d96b');
      r(x, 17, 2, 4, '#7fcf6a');
      r(x, 12, 2, 1, '#ff5c9d');
    }
    r(8, 14, 1, 1, '#8a4636');
  },
  // Rengoku: flame hair and flame-hem cape
  'golden-koi': (r) => {
    base(r, { coat: '#fff6df', eyes: '#f0a21c' });
    for (const [x, h] of [[5, 2], [6, 3], [7, 2], [13, 3], [14, 2], [15, 3], [16, 2]]) r(x, 23 - h, 1, h, '#f0542c');
    r(4, 3, 14, 4, '#ffc93f');
    r(3, 4, 2, 9, '#ffc93f');
    r(17, 4, 2, 9, '#ffc93f');
    r(6, 1, 2, 2, '#ffc93f');
    r(14, 1, 2, 2, '#ffc93f');
    r(8, 2, 6, 1, '#ffdf7a');
    r(3, 11, 2, 4, '#f0542c');
    r(17, 11, 2, 4, '#f0542c');
    r(2, 13, 1, 3, '#f0542c');
    r(19, 13, 1, 3, '#f0542c');
    r(7, 7, 2, 1, '#f0542c');
    r(13, 7, 2, 1, '#f0542c');
    r(6, 9, 3, 1, '#2b1712');
    r(13, 9, 3, 1, '#2b1712');
  },
  // Muichiro: long dark hair fading to mint
  'abyssal-jelly': (r) => {
    r(2, 8, 3, 13, '#1c2733');
    r(17, 8, 3, 13, '#1c2733');
    r(2, 16, 3, 6, '#6fd6cf');
    r(17, 16, 3, 6, '#6fd6cf');
    base(r, { suit: '#2d2a3d', eyes: '#79cfd0' });
    r(5, 17, 2, 5, '#2d2a3d');
    r(15, 17, 2, 5, '#2d2a3d');
    r(4, 3, 14, 4, '#1c2733');
    r(5, 2, 12, 1, '#1c2733');
    r(4, 7, 2, 3, '#1c2733');
    r(16, 7, 2, 3, '#1c2733');
    r(7, 7, 3, 2, '#1c2733');
    r(12, 7, 3, 2, '#1c2733');
  },
  // Gyomei: prayer beads, blind eyes, scar
  leviathan: (r) => {
    base(r, { coat: '#6b7a4f', coatEdge: '#3c4630', eyes: '#ffffff', skin: '#e5b892' });
    for (const x of [7, 13]) r(x, 11, 2, 2, '#f4f4f4');
    r(4, 4, 14, 3, '#16131a');
    r(5, 3, 2, 1, '#16131a');
    r(8, 2, 2, 2, '#16131a');
    r(11, 2, 2, 2, '#16131a');
    r(14, 3, 2, 1, '#16131a');
    r(6, 8, 10, 1, '#b5403c');
    r(8, 13, 1, 2, '#8fc7e8');
    r(14, 13, 1, 2, '#8fc7e8');
    for (const [x, y] of [[6, 16], [8, 17], [10, 18], [12, 17], [14, 16]]) {
      r(x, y, 2, 2, '#b3402f');
      r(x, y, 1, 1, '#f0886a');
    }
  },
  // Obanai: bandaged mouth, striped coat, snake
  'nakama-turtle': (r) => {
    base(r, { coat: '#f2f2f2', eyes: '#e0b93a' });
    r(13, 11, 2, 2, '#3fb7a8');
    for (const y of [17, 19, 21]) {
      r(6, y, 3, 1, '#2b2733');
      r(13, y, 3, 1, '#2b2733');
    }
    r(5, 13, 12, 3, '#f5f0e6');
    r(5, 14, 12, 1, '#d8d0c0');
    r(4, 3, 14, 4, '#17151d');
    r(3, 5, 2, 8, '#17151d');
    r(17, 5, 2, 8, '#17151d');
    r(5, 2, 12, 1, '#17151d');
    r(7, 7, 3, 2, '#17151d');
    r(12, 7, 2, 2, '#17151d');
    r(16, 15, 4, 2, '#ffffff');
    r(19, 13, 2, 3, '#ffffff');
    r(20, 13, 1, 1, '#d33b3b');
  },
  // Sanemi: white spikes, scars, open jacket
  'evil-krill': (r) => {
    base(r, { coat: '#f5f5f5', eyes: '#4a3a6b', skin: '#f0c5a2' });
    r(9, 16, 4, 4, '#f0c5a2');
    r(10, 17, 2, 1, '#c97a6a');
    r(4, 3, 14, 4, '#eef1f5');
    r(3, 5, 2, 4, '#d8dde6');
    r(17, 5, 2, 4, '#d8dde6');
    for (const [x, y] of [[4, 1], [7, 1], [10, 0], [13, 1], [16, 1], [2, 3], [19, 3]]) r(x, y, 2, 3, '#eef1f5');
    r(6, 9, 3, 1, '#b5697a');
    r(13, 9, 3, 1, '#b5697a');
    r(5, 12, 2, 1, '#c97a6a');
    r(14, 8, 3, 1, '#c97a6a');
    r(16, 13, 1, 2, '#c97a6a');
  }
};

const cache = new Map();

/** Returns a small canvas holding the sprite, with a dark outline (or a flat silhouette). */
export function getSprite(id, silhouette = null) {
  const key = `${id}|${silhouette || ''}`;
  if (cache.has(key)) return cache.get(key);
  const raw = document.createElement('canvas');
  raw.width = W + 2;
  raw.height = H + 2;
  const c = raw.getContext('2d');
  (CHIBI[id] || CHIBI['chibi-krill'])((x, y, w, h, color) => {
    c.fillStyle = silhouette || color;
    c.fillRect(x + 1, y + 1, w, h);
  });
  const cv = document.createElement('canvas');
  cv.width = raw.width;
  cv.height = raw.height;
  const o = cv.getContext('2d');
  if (!silhouette) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) o.drawImage(raw, dx, dy);
    o.globalCompositeOperation = 'source-in';
    o.fillStyle = '#12090f';
    o.fillRect(0, 0, cv.width, cv.height);
    o.globalCompositeOperation = 'source-over';
  }
  o.drawImage(raw, 0, 0);
  cache.set(key, cv);
  return cv;
}

const urls = new Map();
export function spriteUrl(id) {
  if (!urls.has(id)) urls.set(id, getSprite(id).toDataURL());
  return urls.get(id);
}
export function spriteImg(id, height = 28) {
  const s = getSprite(id);
  const w = Math.round((s.width / s.height) * height);
  return `<img class="sprite" src="${spriteUrl(id)}" width="${w}" height="${height}" alt="" />`;
}
