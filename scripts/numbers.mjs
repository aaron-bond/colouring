// Builds a picture's paint-by-numbers sheet (TECHNICAL-DESIGN.md 8.2).
//
//   npm run numbers              every reference in art/numbers/
//   npm run numbers -- tulips    just one
//
// Input: the picture's line art (from the catalogue) and a filled
// reference, art/numbers/<id>.svg, in the same viewBox: shapes filled in
// groups, one group per named colour, e.g.
//
//   <g data-name="marigold" fill="#FCC419">…shapes…</g>
//
// Groups paint in document order, so later ones cover earlier ones; a
// colour may have several groups. The palette is the colours in order
// of first appearance, numbered from 1.
//
// The line art is rasterised the way the app does for Fill, and split
// into areas. Each area gets a number at its roomiest point (the
// furthest from any line), with that distance kept so the app knows at
// which zoom the number fits. A big or long area gets more, spread out
// (as printed paint-by-numbers repeats them), at points nearly as roomy.
// The colour is read from the reference at the roomiest point. An area
// the reference leaves unfilled gets no number.
//
// Output: public/pictures/<id>.numbers.json. Runs in headless Chromium,
// so the SVGs are rasterised exactly as the app will.

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { chromium } from '@playwright/test';

const ROOT = new URL('..', import.meta.url).pathname;
const ART = join(ROOT, 'art/numbers');
const PUBLIC = join(ROOT, 'public');
// Raster size for finding areas, on the long side.
const LONG_SIDE = 2048;
// Lines are walls at this alpha and above (engine/fill.ts WALL_ALPHA).
const WALL_ALPHA = 64;
// Areas with less room than this (viewBox units) are slivers where lines
// meet: no number.
const MIN_ROOM = 1.5;
// Repeated numbers in one area are at least this far apart, as a
// fraction of the picture's long side...
const SPACING = 0.2;
// ...and only where there's at least this share of the area's best room.
const REPEAT_ROOM = 0.4;

const catalogue = JSON.parse(await readFile(join(PUBLIC, 'pictures/catalogue.json'), 'utf8'));
const wanted = process.argv.slice(2);
const ids = wanted.length
  ? wanted
  : (await readdir(ART)).filter((f) => f.endsWith('.svg')).map((f) => basename(f, '.svg'));

const browser = await chromium.launch();
const page = await browser.newPage();
let failed = false;
for (const id of ids) {
  const picture = catalogue.pictures.find((p) => p.id === id);
  if (!picture) {
    console.error(`${id}: not in the catalogue`);
    failed = true;
    continue;
  }
  const line = await readFile(join(PUBLIC, picture.svg), 'utf8');
  const fills = await readFile(join(ART, `${id}.svg`), 'utf8');
  const sheet = await page.evaluate(build, {
    line,
    fills,
    longSide: LONG_SIDE,
    wallAlpha: WALL_ALPHA,
    minRoom: MIN_ROOM,
    spacing: SPACING,
    repeatRoom: REPEAT_ROOM,
  });
  if (sheet.error) {
    console.error(`${id}: ${sheet.error}`);
    failed = true;
    continue;
  }
  const out = join(PUBLIC, `pictures/${id}.numbers.json`);
  await writeFile(out, JSON.stringify(sheet.result, null, 0).replace(/\},\{/g, '},\n{') + '\n');
  const counts = sheet.result.palette.map((p, i) => `${i + 1} ${p.name} ×${sheet.result.spots.filter((s) => s.n === i + 1).length}`);
  console.log(`${id}: ${sheet.result.spots.length} numbers, ${sheet.unnumbered} areas left blank · ${counts.join(', ')}`);
  for (const w of sheet.warnings) console.warn(`  ${w}`);
}
await browser.close();
process.exit(failed ? 1 : 0);

// Runs in the page.
async function build({ line, fills, longSide, wallAlpha, minRoom, spacing, repeatRoom }) {
  const viewBoxOf = (svg) => {
    const m = /viewBox\s*=\s*["']\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(svg);
    return m ? m.slice(1).map(Number) : null;
  };
  const vb = viewBoxOf(line);
  if (!vb) return { error: 'the line art has no viewBox' };
  const fvb = viewBoxOf(fills);
  if (!fvb || fvb.join() !== vb.join()) return { error: `the reference's viewBox (${fvb}) must match the line art's (${vb})` };

  // The palette: named groups, in order of first appearance.
  const doc = new DOMParser().parseFromString(fills, 'image/svg+xml');
  const palette = [];
  for (const g of doc.querySelectorAll('g[data-name]')) {
    const name = g.getAttribute('data-name').trim();
    const hex = (g.getAttribute('fill') || '').toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(hex)) return { error: `group "${name}" needs a fill like #RRGGBB` };
    const same = palette.find((p) => p.name === name);
    if (same && same.hex !== hex) return { error: `"${name}" has two colours` };
    if (!same && palette.some((p) => p.hex === hex)) return { error: `${hex} has two names` };
    if (!same) palette.push({ name, hex });
  }
  if (!palette.length) return { error: 'the reference has no <g data-name fill> groups' };

  const [vx, vy, vw, vh] = vb;
  const scale = longSide / Math.max(vw, vh);
  const W = Math.round(vw * scale);
  const H = Math.round(vh * scale);
  const raster = async (svg) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    URL.revokeObjectURL(url);
    return ctx.getImageData(0, 0, W, H).data;
  };
  const lines = await raster(line);
  const colours = await raster(fills);

  // Areas: 4-connected open pixels.
  const N = W * H;
  const label = new Int32Array(N).fill(-1);
  const open = (i) => lines[i * 4 + 3] < wallAlpha;
  let areas = 0;
  const stack = new Int32Array(N);
  for (let start = 0; start < N; start++) {
    if (label[start] !== -1 || !open(start)) continue;
    let top = 0;
    stack[top++] = start;
    label[start] = areas;
    while (top) {
      const i = stack[--top];
      const x = i % W;
      const near = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W];
      for (const j of near) {
        if (j < 0 || j >= N || label[j] !== -1 || !open(j)) continue;
        label[j] = areas;
        stack[top++] = j;
      }
    }
    areas++;
  }

  // Distance to the nearest line (or the page's edge): a 3-4 chamfer
  // transform, so 3 per pixel step.
  const dist = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const x = i % W;
    const y = (i / W) | 0;
    dist[i] = !open(i) ? 0 : x === 0 || y === 0 || x === W - 1 || y === H - 1 ? 3 : 1e9;
  }
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (dist[i] === 0) continue;
      dist[i] = Math.min(dist[i], dist[i - 1] + 3, dist[i - W] + 3, dist[i - W - 1] + 4, dist[i - W + 1] + 4);
    }
  }
  for (let y = H - 2; y > 0; y--) {
    for (let x = W - 2; x > 0; x--) {
      const i = y * W + x;
      if (dist[i] === 0) continue;
      dist[i] = Math.min(dist[i], dist[i + 1] + 3, dist[i + W] + 3, dist[i + W + 1] + 4, dist[i + W - 1] + 4);
    }
  }
  // Each area's roomiest pixel.
  const best = new Int32Array(areas).fill(-1);
  for (let i = 0; i < N; i++) {
    const a = label[i];
    if (a < 0) continue;
    if (best[a] < 0 || dist[i] > dist[best[a]]) best[a] = i;
  }

  // More spots in big or long areas: farthest-point sampling over a grid
  // of the area's roomy pixels, until none is a spacing away from those
  // chosen.
  const spacingPx = spacing * longSide;
  const GRID = 4;
  const candidates = new Map();
  for (let y = 0; y < H; y += GRID) {
    for (let x = 0; x < W; x += GRID) {
      const i = y * W + x;
      const a = label[i];
      if (a < 0 || dist[i] < repeatRoom * dist[best[a]]) continue;
      if (!candidates.has(a)) candidates.set(a, []);
      candidates.get(a).push(i);
    }
  }
  const extra = new Map();
  for (const [a, list] of candidates) {
    const chosen = [best[a]];
    const xy = (i) => [i % W, (i / W) | 0];
    const far = new Float64Array(list.length).fill(Infinity);
    for (;;) {
      const [cx, cy] = xy(chosen[chosen.length - 1]);
      let pick = -1;
      for (let k = 0; k < list.length; k++) {
        const [x, y] = xy(list[k]);
        far[k] = Math.min(far[k], Math.hypot(x - cx, y - cy));
        if (pick < 0 || far[k] > far[pick]) pick = k;
      }
      if (pick < 0 || far[pick] < spacingPx) break;
      chosen.push(list[pick]);
    }
    extra.set(a, chosen.slice(1));
  }

  const warnings = [];
  const spots = [];
  let unnumbered = 0;
  const round = (v) => Math.round(v * 10) / 10;
  for (let a = 0; a < areas; a++) {
    const i = best[a];
    const room = dist[i] / 3 / scale;
    if (room < minRoom) continue;
    const x = i % W;
    const y = (i / W) | 0;
    const at = `(${round(vx + (x + 0.5) / scale)}, ${round(vy + (y + 0.5) / scale)})`;
    const k = i * 4;
    if (colours[k + 3] < 250) {
      unnumbered++;
      continue;
    }
    const hex = '#' + [0, 1, 2].map((c) => colours[k + c].toString(16).padStart(2, '0')).join('').toUpperCase();
    let n = palette.findIndex((p) => p.hex === hex);
    if (n < 0) {
      // Anti-aliasing can't reach a spot this far inside, so a near miss
      // means overlapping translucent fills: take the nearest, and say so.
      const rgb = (h) => [1, 3, 5].map((o) => parseInt(h.slice(o, o + 2), 16));
      const [r, g, b] = rgb(hex);
      let bestD = Infinity;
      palette.forEach((p, idx) => {
        const [pr, pg, pb] = rgb(p.hex);
        const d = (pr - r) ** 2 + (pg - g) ** 2 + (pb - b) ** 2;
        if (d < bestD) [bestD, n] = [d, idx];
      });
      warnings.push(`the area at ${at} is ${hex}, not a palette colour: numbered as ${palette[n].name}`);
    }
    for (const j of [i, ...(extra.get(a) ?? [])]) {
      const jx = j % W;
      const jy = (j / W) | 0;
      spots.push({ x: round(vx + (jx + 0.5) / scale), y: round(vy + (jy + 0.5) / scale), n: n + 1, r: round(dist[j] / 3 / scale) });
    }
  }
  return { result: { viewBox: vb, palette, spots }, unnumbered, warnings };
}
