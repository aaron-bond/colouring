// The field guide's fixed content (docs/CONTEXT.md 9, theme C1): index-tab
// categories, the paint tin's colours, the colour sheet's palettes, and
// plate numbering.

import { colourName } from '../engine/colour';

export interface Category {
  id: string;
  label: string;
  // The index tab's colour.
  tab: string;
  // The watercolour wash behind a plate in this category.
  wash: string;
}

export const CATEGORIES: Category[] = [
  { id: 'animals', label: 'Animals', tab: '#FF7F6B', wash: '#3BB3A0' },
  { id: 'plants', label: 'Plants', tab: '#FFC23D', wash: '#FAB005' },
  { id: 'mandalas', label: 'Mandalas', tab: '#6CC57C', wash: '#845EF7' },
  { id: 'patterns', label: 'Patterns', tab: '#5BB8F0', wash: '#339AF0' },
  { id: 'places', label: 'Places', tab: '#B79BF7', wash: '#F06595' },
  { id: 'pixel', label: 'Pixel art', tab: '#F783AC', wash: '#5C7CFA' },
  { id: 'fantasy', label: 'Fantasy', tab: '#63E6BE', wash: '#BE4BDB' },
];

export function categoryOf(id: string): Category | undefined {
  return CATEGORIES.find((c) => c.id === id);
}

export interface Paint {
  name: string;
  hex: string;
}

// The paint tin: bright colours on the first row, soft and earthy ones on
// the second. More are in the colour sheet (PALETTES and the mixer).
export const PAINTS: Paint[] = [
  { name: 'scarlet', hex: '#F03E3E' },
  { name: 'orange', hex: '#FD7E14' },
  { name: 'saffron', hex: '#FCC419' },
  { name: 'leaf', hex: '#51CF66' },
  { name: 'sea green', hex: '#20C997' },
  { name: 'sky', hex: '#339AF0' },
  { name: 'violet', hex: '#7950F2' },
  { name: 'rose', hex: '#F06595' },
  { name: 'wash teal', hex: '#8FD3C7' },
  { name: 'wash pink', hex: '#F7A8C4' },
  { name: 'cream', hex: '#FFE8A3' },
  { name: 'sienna', hex: '#A0522D' },
  { name: 'umber', hex: '#5C3D2E' },
  { name: 'indigo', hex: '#364FC7' },
  { name: 'slate', hex: '#868E96' },
  { name: 'lamp black', hex: '#2B2622' },
];

export const DEFAULT_PAINT = PAINTS[7];

export interface Palette {
  name: string;
  paints: Paint[];
}

// The colour sheet's palettes (docs/CONTEXT.md 9: Pastels, Earth, Skin
// tones, Greys), eight each.
export const PALETTES: Palette[] = [
  {
    name: 'Pastels',
    paints: [
      { name: 'blush', hex: '#F9C6CF' },
      { name: 'peach', hex: '#FFD8B5' },
      { name: 'butter', hex: '#FFF1A8' },
      { name: 'mint', hex: '#C8F0C8' },
      { name: 'sea glass', hex: '#B8E6E0' },
      { name: 'powder blue', hex: '#BFDBFE' },
      { name: 'lilac', hex: '#D9C8F5' },
      { name: 'orchid', hex: '#EBC7E8' },
    ],
  },
  {
    name: 'Earth',
    paints: [
      { name: 'ochre', hex: '#C99A2E' },
      { name: 'terracotta', hex: '#C4623A' },
      { name: 'rust', hex: '#9C3D1F' },
      { name: 'olive', hex: '#7D7A3A' },
      { name: 'moss', hex: '#5E7A3A' },
      { name: 'clay', hex: '#B5876A' },
      { name: 'sand', hex: '#D8C3A0' },
      { name: 'bark', hex: '#4A3628' },
    ],
  },
  {
    name: 'Skin tones',
    paints: [
      { name: 'porcelain', hex: '#FBE3D3' },
      { name: 'ivory', hex: '#F3CFB3' },
      { name: 'beige', hex: '#E5B48F' },
      { name: 'honey', hex: '#D19A6E' },
      { name: 'tan', hex: '#B47E57' },
      { name: 'caramel', hex: '#946140' },
      { name: 'chestnut', hex: '#6F4630' },
      { name: 'espresso', hex: '#4A2E22' },
    ],
  },
  {
    name: 'Greys',
    paints: [
      { name: 'white', hex: '#FFFFFF' },
      { name: 'mist', hex: '#E9ECEF' },
      { name: 'silver', hex: '#CED4DA' },
      { name: 'pebble', hex: '#ADB5BD' },
      { name: 'ash', hex: '#6C757D' },
      { name: 'iron', hex: '#495057' },
      { name: 'charcoal', hex: '#343A40' },
      { name: 'ink black', hex: '#111111' },
    ],
  },
];

// The tin's own paint for `hex` if it has one (so its pan lights up),
// else a named palette colour, else a mixed colour named in words.
export function paintFor(hex: string): Paint {
  const up = hex.toUpperCase();
  const named = [...PAINTS, ...PALETTES.flatMap((p) => p.paints)].find((p) => p.hex.toUpperCase() === up);
  return named ?? { name: colourName(up), hex: up };
}

export function inTin(hex: string): boolean {
  return PAINTS.some((p) => p.hex.toUpperCase() === hex.toUpperCase());
}

const TAPES = ['yellow', 'pink', 'green', 'violet', 'blue'];

// Washi tape colours and slight tilts, varied but stable per plate.
export function tapeFor(plate: number): string {
  return TAPES[plate % TAPES.length];
}

export function tiltFor(plate: number): number {
  return [-1.2, 1, 0.8, -0.8, 0.5, -0.5][plate % 6];
}

// "Plate IV", or "Blank plate" for the blank page (plate 0).
export function plateLabel(plate: number): string {
  return plate > 0 ? `Plate ${roman(plate)}` : 'Blank plate';
}

// The blank page's wash: plain paper-brown, no category colour.
export const BLANK_WASH = '#C9B99A';

export function roman(n: number): string {
  if (n <= 0) return '';
  const table: [number, string][] = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let out = '';
  for (const [value, numeral] of table) {
    while (n >= value) {
      out += numeral;
      n -= value;
    }
  }
  return out;
}
