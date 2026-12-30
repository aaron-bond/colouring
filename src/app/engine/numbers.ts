// Paint by numbers (TECHNICAL-DESIGN.md 8.2): an optional overlay on a
// picture. Every area shows the number of its colour in the picture's
// own palette, and the paint tin swaps to that palette. Nothing checks
// the colouring: a number simply goes once colour covers its spot,
// whatever the colour, and comes back if that colour is undone or
// erased.
//
// A picture's sheet (pictures/<id>.numbers.json) is built from a filled
// reference by scripts/numbers.mjs: the palette, and one spot per area
// with the room around it, in the picture's viewBox units.

import { Size } from './history';
import { Point } from './viewport';

export interface NumberColour {
  name: string;
  hex: string;
}

export interface NumberSheet {
  // [x, y, width, height], as the SVG's viewBox.
  viewBox: [number, number, number, number];
  palette: NumberColour[];
  // n is 1-based into the palette; r is the distance from (x, y) to the
  // nearest line.
  spots: { x: number; y: number; n: number; r: number }[];
}

// A spot in document pixels.
export interface NumberSpot extends Point {
  n: number;
  // Room around the spot, in document pixels.
  room: number;
}

// The numbers' size on screen, in CSS px, at any zoom.
export const NUMBER_PX = 14;
// A number shows once its area has this much room on screen around it
// (a little more than half the number's height).
const ROOM_NEEDED_PX = 9;
// A spot counts as coloured over once either layer's alpha reaches this.
export const COVERED_ALPHA = 40;

// Checks a sheet loaded from JSON. Throws if it isn't one.
export function parseSheet(json: unknown): NumberSheet {
  const s = json as Partial<NumberSheet>;
  const ok =
    Array.isArray(s?.viewBox) &&
    s.viewBox.length === 4 &&
    s.viewBox.every((v) => typeof v === 'number') &&
    s.viewBox[2] > 0 &&
    s.viewBox[3] > 0 &&
    Array.isArray(s.palette) &&
    s.palette.length > 0 &&
    s.palette.every((p) => typeof p?.name === 'string' && /^#[0-9A-F]{6}$/i.test(p?.hex ?? '')) &&
    Array.isArray(s.spots) &&
    s.spots.every(
      (p) =>
        typeof p?.x === 'number' &&
        typeof p.y === 'number' &&
        typeof p.r === 'number' &&
        Number.isInteger(p.n) &&
        p.n >= 1 &&
        p.n <= s.palette!.length,
    );
  if (!ok) throw new Error('not a paint-by-numbers sheet');
  return s as NumberSheet;
}

// The sheet's spots in document pixels, for a document of `size`.
export function spotsFor(sheet: NumberSheet, size: Size): NumberSpot[] {
  const [vx, vy, vw, vh] = sheet.viewBox;
  const kx = size.width / vw;
  const ky = size.height / vh;
  return sheet.spots.map((s) => ({ x: (s.x - vx) * kx, y: (s.y - vy) * ky, n: s.n, room: s.r * Math.min(kx, ky) }));
}

// The view scale (screen px per document px) at which a spot's number
// first fits.
export function scaleToShow(spot: NumberSpot): number {
  return ROOM_NEEDED_PX / spot.room;
}

// Which spots have colour over them: 1 where either layer's alpha
// there (from `alphaAt`) has reached COVERED_ALPHA.
export function coveredSpots(spots: NumberSpot[], alphaAt: (x: number, y: number) => number): Uint8Array {
  const covered = new Uint8Array(spots.length);
  spots.forEach((s, i) => (covered[i] = alphaAt(Math.floor(s.x), Math.floor(s.y)) >= COVERED_ALPHA ? 1 : 0));
  return covered;
}
