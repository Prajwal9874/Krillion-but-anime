/**
 * Hand-drawn pixel sprites. `half` sprites store only the left side and are mirrored.
 * a = body, b = shade, c = highlight, w = white, k = dark
 */
const KRILL = [
  '..b.....b.....', '...b...b......', '....b.b.......', '..aaaaaa......',
  '.aawkaaaaa....', 'aaakkaaaaaa...', '.aaaaaabaaaa..', '..b.b..aabaa..',
  '.b.b.b..aaba..', '..b.b.b.aaaa..', '....b..aaba...', '......aaaa....',
  '....caaaa.....', '...cc.c.......'
];

const DEFS = {
  'chibi-krill': { p: { a: '#ff3f6c', b: '#b3184a', c: '#ff8fa8' }, rows: KRILL },
  'evil-krill': {
    p: { a: '#a855f7', b: '#5b21b6', c: '#ff3f6c', w: '#ffd23f' },
    rows: ['..c..c........', '..cc.cc.......', ...KRILL.slice(2)]
  },
  'shinobi-squid': {
    p: { a: '#4cc9f0', b: '#1d6fa5', c: '#22304f' }, half: true,
    rows: ['......a', '.....aa', '....aaa', '...aaaa', '.aaaaaa', '...aaaa', '...cccc', '...cwkc', '...cccc', '...aaaa', '..a.a.a', '..a.a.a', '.b..b.b', '.b.b..b']
  },
  'mecha-octo': {
    p: { a: '#9d6bff', b: '#5a36b8', c: '#59e3a7' }, half: true,
    rows: ['....ccc', '...aaaa', '..aaaaa', '.aaaaaa', '.aawwka', '.aawkka', '.aaaaaa', '..aaaab', '..aaaaa', '.aa.a.a', 'aa.aa.a', 'a..a.bb', 'bb.b.b.', '...b.b.']
  },
  'senpai-shark': {
    p: { a: '#6fa8c9', b: '#3d6f94', c: '#e6f4fa' },
    rows: ['.......b..........', '......bb..........', '.....aaa........b.', '...aaaaaaa.....ab.', '.aaaaaaaaaaaaaaa..', 'aakaaaaaaaaaaaa...', 'aaaaababaaaaa.aa..', '.cwcwccccca....ab.', '...ccccccc......b.', '......aa..........', '.....bb...........']
  },
  'kawaii-puffer': {
    p: { a: '#ffc93f', b: '#c9822b', c: '#fff3cf' }, half: true,
    rows: ['...b..b', '....aaa', '.b.aaaa', '..aaaaa', '.aaawka', 'baaakka', 'aaaaaaa', 'bacccab', '.accccc', '..acccc', '.b.cccc', '....ccc', '...b..b']
  },
  'golden-koi': {
    p: { a: '#ff9d2e', b: '#e2541b', c: '#fff3cf' },
    rows: ['....bb......', '..aaaab...b.', '.akaacaa.bb.', 'aaaaaccaaab.', '.aaccaaa.bb.', '..aaaab...b.', '....b.......']
  },
  'abyssal-jelly': {
    p: { a: '#ee7bff', b: '#9a3fc9', c: '#ffd6ff' }, half: true,
    rows: ['....aaa', '..aacca', '.aacaaa', '.acaaaa', 'aaaawka', 'aaaaaaa', 'abababa', '.a..a.a', '.b..b.a', '..b.b.b', '..b.b.b', '.b...b.', '.....b.']
  },
  leviathan: {
    p: { a: '#ff5d5d', b: '#9e1f3b', c: '#ffd23f' },
    rows: ['..c.c...............', '..cc.cc....b........', '.aaaaaa...aab...b...', 'aawkaaab.aaaaa.bab..', 'aaaaaaaabaaabaaaaaa.', 'cwcwaaaaaab..baab.aa', '.aaa.aaaab....bb...a', '......ccc.........ba', '..................b.']
  },
  'nakama-turtle': {
    p: { a: '#59c98a', b: '#2b7a56', c: '#b7e08a' }, half: true,
    rows: ['.....cc', '.....ck', '.....cc', 'cc.bbbb', '.ccbaaa', '..bbaba', '..babaa', '..baaba', '..bbaba', '..cbaaa', '.cc.bbb', '.c....c']
  }
};

const cache = new Map();

/** Returns a small canvas holding the sprite (optionally a flat silhouette). */
export function getSprite(id, silhouette = null) {
  const key = `${id}|${silhouette || ''}`;
  if (cache.has(key)) return cache.get(key);
  const def = DEFS[id] || DEFS['chibi-krill'];
  const rows = def.half ? def.rows.map((r) => r + [...r].reverse().join('')) : def.rows;
  const cv = document.createElement('canvas');
  cv.width = Math.max(...rows.map((r) => r.length));
  cv.height = rows.length;
  const ctx = cv.getContext('2d');
  const pal = { w: '#ffffff', k: '#0a1024', ...def.p };
  rows.forEach((r, y) =>
    [...r].forEach((ch, x) => {
      if (ch === '.') return;
      ctx.fillStyle = silhouette || pal[ch];
      ctx.fillRect(x, y, 1, 1);
    })
  );
  cache.set(key, cv);
  return cv;
}

const urls = new Map();
export function spriteImg(id, height = 28) {
  if (!urls.has(id)) urls.set(id, getSprite(id).toDataURL());
  const s = getSprite(id);
  const w = Math.round((s.width / s.height) * height);
  return `<img class="sprite" src="${urls.get(id)}" width="${w}" height="${height}" alt="" />`;
}
