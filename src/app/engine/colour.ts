// Colour maths for the mixer (TECHNICAL-DESIGN.md 7, "colour"): hex and
// HSV conversions, a friendly name for any mixed colour ("pale blue"),
// and the recent-colours list.

export interface Hsv {
  // 0-360
  h: number;
  // 0-1
  s: number;
  // 0-1
  v: number;
}

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const part = (c: number) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`.toUpperCase();
}

export function hexToHsv(hex: string): Hsv {
  const [r, g, b] = hexToRgb(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const c = v * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r, g, b] =
    hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const m = v - c;
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

const HUES: [number, string][] = [
  [15, 'red'],
  [40, 'orange'],
  [65, 'yellow'],
  [90, 'lime'],
  [160, 'green'],
  [195, 'teal'],
  [250, 'blue'],
  [285, 'violet'],
  [320, 'purple'],
  [345, 'pink'],
  [360, 'red'],
];

// A short everyday name for a mixed colour, shown under the current
// swatch: "pale blue", "deep green", "brown", "grey".
export function colourName(hex: string): string {
  const [r, g, b] = hexToRgb(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
  const { h } = hexToHsv(hex);
  if (s < 0.12 || max - min < 0.06) {
    if (l > 0.93) return 'white';
    if (l < 0.1) return 'black';
    return l > 0.7 ? 'pale grey' : l < 0.3 ? 'dark grey' : 'grey';
  }
  let hue = HUES.find(([limit]) => h < limit)![1];
  if ((hue === 'orange' || hue === 'red' || hue === 'yellow') && l < 0.42 && h >= 10 && h < 50) hue = 'brown';
  if (l > 0.78) return `pale ${hue}`;
  if (l < 0.28) return `deep ${hue}`;
  if (s < 0.35) return `dusty ${hue}`;
  return hue;
}

// The recent-colours list after using `hex`: newest first, no repeats.
export function withRecent(recents: string[], hex: string, max = 8): string[] {
  const up = hex.toUpperCase();
  return [up, ...recents.filter((c) => c.toUpperCase() !== up)].slice(0, max);
}

// OKLCH (Björn Ottosson's OKLab in polar form): a colour space where
// equal lightness looks equally light, so palettes built in it have an
// even spread of lights and darks. l 0-1, c 0-~0.37, h 0-360.
export interface Oklch {
  l: number;
  c: number;
  h: number;
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function hexToOklch(hex: string): Oklch {
  const [r, g, b] = hexToRgb(hex).map((c) => toLinear(c / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = (Math.atan2(B, A) * 180) / Math.PI;
  return { l: L, c: Math.hypot(A, B), h: h < 0 ? h + 360 : h };
}

// Linear sRGB for an OKLCH colour; may be outside 0-1 (out of gamut).
function oklchToLinear({ l: L, c, h }: Oklch): [number, number, number] {
  const A = c * Math.cos((h * Math.PI) / 180);
  const B = c * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (rgb: number[]) => rgb.every((c) => c >= -0.0005 && c <= 1.0005);

// The nearest screen colour: keeps lightness and hue, and lowers the
// chroma until the colour fits in sRGB.
export function oklchToHex(colour: Oklch): string {
  const l = Math.min(1, Math.max(0, colour.l));
  let c = Math.max(0, colour.c);
  if (!inGamut(oklchToLinear({ l, c, h: colour.h }))) {
    let lo = 0;
    let hi = c;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinear({ l, c: mid, h: colour.h }))) lo = mid;
      else hi = mid;
    }
    c = lo;
  }
  const [r, g, b] = oklchToLinear({ l, c, h: colour.h }).map((v) => fromLinear(Math.min(1, Math.max(0, v))) * 255);
  return rgbToHex(r, g, b);
}

// Colour harmonies: hue offsets from the picked colour, and a friendly
// name for the sheet.
export const HARMONIES = [
  { id: 'complementary', name: 'opposites', offsets: [0, 180] },
  { id: 'split', name: 'split opposites', offsets: [0, 150, 210] },
  { id: 'analogous', name: 'neighbours', offsets: [0, 30, -30] },
  { id: 'triadic', name: 'triad', offsets: [0, 120, 240] },
  { id: 'square', name: 'square', offsets: [0, 90, 180, 270] },
] as const;

export type HarmonyId = (typeof HARMONIES)[number]['id'];

export interface SuggestedPalette {
  // The colour it was built from; always one of `colours`.
  base: string;
  harmony: HarmonyId;
  // Light to dark.
  colours: string[];
}

// A small seeded random generator (mulberry32), so a colour's first
// suggestion is the same every time and tests are repeatable.
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashHex(hex: string): number {
  return parseInt(hexToRgb(hex).map((c) => c.toString(16).padStart(2, '0')).join(''), 16) || 1;
}

// A palette of `size` colours that goes with `hex` (TECHNICAL-DESIGN.md
// 7, "suggested palettes"), like a palette generator rather than a
// colour wheel: a random harmony gives the hues, and lightness and
// chroma are spread so the set has a light, a dark and a muted colour
// alongside the picked one.
export function suggestPalette(hex: string, random: () => number = Math.random, size = 5): SuggestedPalette {
  const base = hex.toUpperCase();
  const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)];
  const jitter = (amount: number) => (random() * 2 - 1) * amount;
  const harmony = pick(HARMONIES);
  const own = hexToOklch(base);
  // A grey has no hue of its own: take one at random, and give the
  // other colours some chroma so the palette isn't all greys.
  const grey = own.c < 0.03;
  const hue = grey ? random() * 360 : own.h;
  const chroma = grey ? 0.1 + random() * 0.06 : Math.max(own.c, 0.08);

  // Evenly spread lightness levels with a little jitter; the picked
  // colour takes the nearest one and the others fill the rest.
  // The range varies too, from near-white to a soft light and from a
  // deep dark to a mid one.
  const top = 0.87 + random() * 0.08;
  const bottom = 0.25 + random() * 0.15;
  const levels = Array.from({ length: size }, (_, i) => top - (i * (top - bottom)) / (size - 1) + jitter(0.02));
  const nearest = levels.reduce((best, l, i) => (Math.abs(l - own.l) < Math.abs(levels[best] - own.l) ? i : best), 0);
  levels.splice(nearest, 1);

  // Every harmony hue appears before any repeats (the picked hue last),
  // in a random order so a hue isn't always the light one or the dark.
  const hues = [...shuffled(harmony.offsets.slice(1), random), ...harmony.offsets].map((o) => hue + o);
  shuffledInPlace(levels, random);
  const muted = Math.floor(random() * levels.length);
  const others = levels.map((l, i) => {
    const h = hues[i % hues.length] + jitter(15);
    const c = i === muted ? 0.025 + random() * 0.025 : chroma * (0.7 + random() * 0.6);
    return { l, hex: oklchToHex({ l, c, h }) };
  });

  const colours = [{ l: own.l, hex: base }, ...others]
    .sort((a, b) => b.l - a.l)
    .map((c) => c.hex)
    .filter((c, i, all) => all.indexOf(c) === i);
  return { base, harmony: harmony.id, colours };
}

function shuffledInPlace<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

const shuffled = <T>(items: readonly T[], random: () => number) => shuffledInPlace([...items], random);
