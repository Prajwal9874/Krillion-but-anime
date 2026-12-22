/**
 * Score tiers (each is a Hashira, weakest to strongest), castle zones, and the slayers you can play as.
 */

const tier = (id, name, subtitle, min, range, sprite, emoji, color) => ({
  id, name, subtitle, min, range, sprite, emoji, gridEmoji: emoji, color, bg: `${color}2b`
});

export const TIERS = [
  tier('miss', 'Defeated', 'No points', 0, '0m', null, '⬜', '#a08c94'),
  tier('plankton', 'Shinobu', 'Insect Hashira', 1, '100–190m', 'shinobi-squid', '🦋', '#b78bff'),
  tier('known', 'Tengen', 'Sound Hashira', 200, '200–290m', 'mecha-octo', '🎵', '#59c7ff'),
  tier('schooler', 'Mitsuri', 'Love Hashira', 300, '300–490m', 'kawaii-puffer', '💗', '#ff8ac2'),
  tier('rare', 'Rengoku', 'Flame Hashira', 500, '500–740m', 'golden-koi', '🔥', '#ff8a3c'),
  tier('deep-cut', 'Sanemi', 'Wind Hashira', 750, '750–950m', 'evil-krill', '🌪️', '#7fe6a0'),
  tier('krillion', 'Gyomei', 'Stone Hashira · one in an Anillion', 1000, '1,000m', 'leviathan', '🪨', '#ffd23f')
];

export const ZONES = [
  { min: 0, name: 'Castle gate' },
  { min: 1500, name: 'Paper halls' },
  { min: 3500, name: 'Turning stairs' },
  { min: 5200, name: 'Upper moons' },
  { min: 6300, name: "Muzan's hall" }
];

// The ids are from the old sea creatures, so nobody loses what they unlocked
const buddy = (id, name, title, color, unlockHint = null) => ({
  id, name, title, color, unlockHint: unlockHint || 'Unlocked from the start', defaultUnlocked: !unlockHint
});

export const DIVE_BUDDIES = [
  buddy('chibi-krill', 'Tanjiro', 'Demon Slayer', '#4cc9aa'),
  buddy('shinobi-squid', 'Shinobu', 'Insect Hashira', '#b78bff'),
  buddy('mecha-octo', 'Tengen', 'Sound Hashira', '#59c7ff'),
  buddy('senpai-shark', 'Giyu', 'Water Hashira', '#4f8fe0'),
  buddy('kawaii-puffer', 'Mitsuri', 'Love Hashira', '#ff8ac2'),
  buddy('golden-koi', 'Rengoku', 'Flame Hashira', '#ff8a3c', 'Reach 4,000m in one 7-question dive'),
  buddy('abyssal-jelly', 'Muichiro', 'Mist Hashira', '#6fd6cf', 'Land an answer worth 750m or more'),
  buddy('leviathan', 'Gyomei', 'Stone Hashira', '#ffd23f', 'Land a 1,000m answer'),
  buddy('nakama-turtle', 'Obanai', 'Serpent Hashira', '#e8e8e8', 'Finish a live room or friend challenge'),
  buddy('evil-krill', 'Sanemi', 'Wind Hashira', '#7fe6a0', 'Finish 3 dives or a 2-day streak')
];

export function getTierForDepth(depth) {
  if (!depth || depth <= 0) return TIERS[0];
  for (let i = TIERS.length - 1; i >= 1; i--) {
    if (depth >= TIERS[i].min) return TIERS[i];
  }
  return TIERS[1];
}

export function getZoneForTotalDepth(totalDepth, questionCount = 7) {
  const scaled = questionCount === 7 ? totalDepth : Math.round((totalDepth / Math.max(1, questionCount)) * 7);
  let zone = ZONES[0];
  for (const z of ZONES) {
    if (scaled >= z.min) zone = z;
  }
  return zone;
}

export function getOverallRank(totalDepth, questionCount = 7) {
  const max = questionCount * 1000;
  const ratio = max > 0 ? totalDepth / max : 0;
  if (ratio >= 0.85) return { title: 'Hashira Legend', badge: '👑', color: '#fbbf24' };
  if (ratio >= 0.7) return { title: 'Hashira', badge: '💎', color: '#f472b6' };
  if (ratio >= 0.52) return { title: 'Kinoe Slayer', badge: '⚔️', color: '#c084fc' };
  if (ratio >= 0.35) return { title: 'Skilled Slayer', badge: '🏮', color: '#34d399' };
  if (ratio >= 0.15) return { title: 'Rookie Slayer', badge: '🎋', color: '#38bdf8' };
  return { title: 'Trainee', badge: '🍙', color: '#94a3b8' };
}
