/**
 * Depth tiers, ocean zones, and collectible anime Dive Buddies.
 */

export const TIERS = [
  {
    id: 'miss',
    name: 'Wipeout',
    subtitle: 'Surface Miss',
    min: 0,
    max: 0,
    emoji: '🫧',
    gridEmoji: '⬜',
    color: '#94a3b8',
    bg: 'rgba(148, 163, 184, 0.14)'
  },
  {
    id: 'plankton',
    name: 'Plankton',
    subtitle: 'Surface Zone',
    min: 1,
    max: 100,
    emoji: '🦐',
    gridEmoji: '🟦',
    color: '#38bdf8',
    bg: 'rgba(56, 189, 248, 0.16)'
  },
  {
    id: 'too-clever',
    name: 'Too Clever',
    subtitle: 'Joke Answer',
    min: 150,
    max: 150,
    emoji: '🤡',
    gridEmoji: '🟧',
    color: '#fb923c',
    bg: 'rgba(251, 146, 60, 0.16)'
  },
  {
    id: 'schooler',
    name: 'Schooler',
    subtitle: 'Sunlit Reef',
    min: 300,
    max: 300,
    emoji: '🐟',
    gridEmoji: '🟩',
    color: '#34d399',
    bg: 'rgba(52, 211, 153, 0.16)'
  },
  {
    id: 'rare',
    name: 'Rare',
    subtitle: 'Twilight Zone',
    min: 600,
    max: 600,
    emoji: '🪼',
    gridEmoji: '🟨',
    color: '#fbbf24',
    bg: 'rgba(251, 191, 36, 0.16)'
  },
  {
    id: 'deep-cut',
    name: 'Deep Cut',
    subtitle: 'Midnight Zone',
    min: 850,
    max: 850,
    emoji: '🐙',
    gridEmoji: '🟪',
    color: '#c084fc',
    bg: 'rgba(192, 132, 252, 0.18)'
  },
  {
    id: 'krillion',
    name: 'One in an Anikrillion',
    subtitle: 'Abyssal Trench',
    min: 1000,
    max: 1000,
    emoji: '👑',
    gridEmoji: '💎',
    color: '#f472b6',
    bg: 'rgba(244, 114, 182, 0.22)'
  }
];

export const OCEAN_ZONES = [
  { min: 0, name: 'Epipelagic (Sunlit Surface)', accent: '#38bdf8', skyTop: '#082f49', skyBottom: '#0c4a6e' },
  { min: 1500, name: 'Mesopelagic (Twilight Zone)', accent: '#818cf8', skyTop: '#0f172a', skyBottom: '#1e1b4b' },
  { min: 3500, name: 'Bathypelagic (Midnight Zone)', accent: '#c084fc', skyTop: '#090d24', skyBottom: '#170f2e' },
  { min: 5200, name: 'Abyssopelagic (Abyssal Trench)', accent: '#f472b6', skyTop: '#050614', skyBottom: '#13071c' },
  { min: 6300, name: 'Hadal (One in an Anikrillion)', accent: '#fbbf24', skyTop: '#02030a', skyBottom: '#0d0517' }
];

export const DIVE_BUDDIES = [
  {
    id: 'chibi-krill',
    name: 'Chibi Krill',
    emoji: '🦐',
    color: '#fb7185',
    title: 'Starter Mascot',
    unlockHint: 'Unlocked from the start',
    defaultUnlocked: true
  },
  {
    id: 'shinobi-squid',
    name: 'Shinobi Squid',
    emoji: '🦑',
    color: '#38bdf8',
    title: 'Leaf Village Swimmer',
    unlockHint: 'Unlocked from the start',
    defaultUnlocked: true
  },
  {
    id: 'mecha-octo',
    name: 'Mecha Octo',
    emoji: '🐙',
    color: '#a855f7',
    title: 'Unit-08 Pilot',
    unlockHint: 'Unlocked from the start',
    defaultUnlocked: true
  },
  {
    id: 'senpai-shark',
    name: 'Senpai Shark',
    emoji: '🦈',
    color: '#22d3ee',
    title: 'Notice Me, Diver',
    unlockHint: 'Unlocked from the start',
    defaultUnlocked: true
  },
  {
    id: 'kawaii-puffer',
    name: 'Kawaii Puffer',
    emoji: '🐡',
    color: '#fbbf24',
    title: 'Tsundere Puff',
    unlockHint: 'Unlocked from the start',
    defaultUnlocked: true
  },
  {
    id: 'golden-koi',
    name: 'Golden Koi',
    emoji: '🐠',
    color: '#f59e0b',
    title: '4,000m+ Diver',
    unlockHint: 'Reach 4,000m+ in a single 7-question dive',
    defaultUnlocked: false
  },
  {
    id: 'abyssal-jelly',
    name: 'Bioluminescent Jelly',
    emoji: '🪼',
    color: '#e879f9',
    title: 'Deep Cut Hunter',
    unlockHint: 'Land a Deep Cut (850m) answer',
    defaultUnlocked: false
  },
  {
    id: 'leviathan',
    name: 'Abyssal Leviathan',
    emoji: '🐉',
    color: '#f43f5e',
    title: 'One in an Anikrillion',
    unlockHint: 'Score 1,000m on any single question',
    defaultUnlocked: false
  },
  {
    id: 'nakama-turtle',
    name: 'Nakama Turtle',
    emoji: '🐢',
    color: '#34d399',
    title: 'Party Diver',
    unlockHint: 'Finish a Live Room or Friend Challenge',
    defaultUnlocked: false
  },
  {
    id: 'evil-krill',
    name: 'Demon King Krill',
    emoji: '😈',
    color: '#c084fc',
    title: 'Seasoned Otaku',
    unlockHint: 'Complete 3 dives or a 2-day Daily streak',
    defaultUnlocked: false
  }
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
  let zone = OCEAN_ZONES[0];
  for (const z of OCEAN_ZONES) {
    if (scaled >= z.min) zone = z;
  }
  return zone;
}

export function getOverallRank(totalDepth, questionCount = 7) {
  const max = questionCount * 1000;
  const ratio = max > 0 ? totalDepth / max : 0;
  if (ratio >= 0.85) return { title: 'Abyssal Otaku Legend', badge: '👑', color: '#fbbf24' };
  if (ratio >= 0.7) return { title: 'Deep Cut Connoisseur', badge: '💎', color: '#f472b6' };
  if (ratio >= 0.52) return { title: 'Twilight Trench Diver', badge: '🐙', color: '#c084fc' };
  if (ratio >= 0.35) return { title: 'Coral Reef Regular', badge: '🪼', color: '#34d399' };
  if (ratio >= 0.15) return { title: 'Shonen Tourist', badge: '🐟', color: '#38bdf8' };
  return { title: 'Surface Plankton', badge: '🦐', color: '#94a3b8' };
}
