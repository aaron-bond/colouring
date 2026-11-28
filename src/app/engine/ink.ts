// Ink lines on the blank page (TECHNICAL-DESIGN.md 8.1): a freehand
// stroke is turned into a smooth vector line, drawn like the pictures'
// own line art, and it becomes a wall for tap-to-fill.
//
// Shaping a stroke: resample it evenly, smooth away the wobble, close it
// if it ends where it began, snap a loose end onto a line it nearly
// touches or onto the page's edge (so fills don't leak through small
// gaps), then keep only the
// points needed (Ramer-Douglas-Peucker). The line is a centripetal
// Catmull-Rom spline through those points, which never loops or
// overshoots, drawn as cubic Béziers.
//
// Pure geometry in document pixels, so it is tested without a canvas.

import { Rect, Size } from './history';
import { Point } from './viewport';

// The pictures' line colour and weight: 3.4 units on an 800-unit side.
export const INK_COLOUR = '#3A2E22';
export const INK_WIDTH_FRACTION = 3.4 / 800;

export interface InkLine {
  // The spline's points, in document pixels.
  points: Point[];
  closed: boolean;
}

export interface InkOptions {
  // How far the line may stray from the smoothed stroke: lower keeps more
  // detail.
  tolerance: number;
  // How much wobble is smoothed away: the half-width of the averaging
  // window, as a distance along the stroke.
  smoothing: number;
  // Ends closer than this together close the line into a loop.
  closeGap: number;
  // A loose end closer than this to a line is joined onto it.
  snapGap: number;
}

// Options in screen pixels, scaled to document pixels for the current
// zoom, so a line behaves the same however far in the page is zoomed.
// Tuned on the tablet from the diagnostics gear.
export const INK_SCREEN: InkOptions = { tolerance: 1.5, smoothing: 12, closeGap: 28, snapGap: 22 };

export function inkOptions(scale: number, screen: InkOptions = INK_SCREEN): InkOptions {
  return {
    tolerance: screen.tolerance / scale,
    smoothing: screen.smoothing / scale,
    closeGap: screen.closeGap / scale,
    snapGap: screen.snapGap / scale,
  };
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function pathLength(points: Point[]): number {
  let n = 0;
  for (let i = 1; i < points.length; i++) n += dist(points[i - 1], points[i]);
  return n;
}

// Points every `step` along the polyline, ending on its last point.
export function resample(points: Point[], step: number): Point[] {
  if (points.length < 2) return points.slice();
  const out = [points[0]];
  let carry = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const d = dist(a, b);
    let t = step - carry;
    while (t <= d) {
      out.push({ x: a.x + ((b.x - a.x) * t) / d, y: a.y + ((b.y - a.y) * t) / d });
      t += step;
    }
    carry = d - (t - step);
  }
  const last = points[points.length - 1];
  if (dist(out[out.length - 1], last) > step * 0.25) out.push(last);
  else out[out.length - 1] = last;
  return out;
}

// A moving average over `radius` neighbours each side. An open line keeps
// its end points, and the window is cut short near them (so it leans
// inwards there); a closed one wraps round.
export function smooth(points: Point[], radius: number, closed: boolean): Point[] {
  const n = points.length;
  if (radius < 1 || n < 3) return points.slice();
  const r = closed ? Math.min(radius, Math.floor((n - 1) / 2)) : radius;
  return points.map((p, i) => {
    if (!closed && (i === 0 || i === n - 1)) return p;
    const from = closed ? i - r : Math.max(0, i - r);
    const to = closed ? i + r : Math.min(n - 1, i + r);
    let x = 0;
    let y = 0;
    for (let k = from; k <= to; k++) {
      const q = points[((k % n) + n) % n];
      x += q.x;
      y += q.y;
    }
    const count = to - from + 1;
    return { x: x / count, y: y / count };
  });
}

function segmentDistance(p: Point, a: Point, b: Point): { d: number; at: Point } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  const at = { x: a.x + dx * t, y: a.y + dy * t };
  return { d: dist(p, at), at };
}

// Ramer-Douglas-Peucker: the fewest points that stay within `tolerance`
// of the polyline.
export function simplify(points: Point[], tolerance: number): Point[] {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let worst = 0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const { d } = segmentDistance(points[i], points[first], points[last]);
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (index >= 0 && worst > tolerance) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

// Splits spans longer than `max` evenly, so the spline through the points
// follows the straight runs (a long span would bow with its neighbours).
export function densify(points: Point[], max: number, closed: boolean): Point[] {
  const out: Point[] = [];
  const n = points.length;
  const spans = closed ? n : n - 1;
  for (let i = 0; i < spans; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    out.push(a);
    const parts = Math.ceil(dist(a, b) / max);
    for (let k = 1; k < parts; k++) out.push({ x: a.x + ((b.x - a.x) * k) / parts, y: a.y + ((b.y - a.y) * k) / parts });
  }
  if (!closed) out.push(points[n - 1]);
  return out;
}

// The nearest point on any of `polylines` to `p`, within `limit`.
function nearestOn(p: Point, polylines: Point[][], limit: number): Point | null {
  let best: Point | null = null;
  let bestD = limit;
  for (const line of polylines) {
    for (let i = 1; i < line.length; i++) {
      const { d, at } = segmentDistance(p, line[i - 1], line[i]);
      if (d <= bestD) {
        bestD = d;
        best = at;
      }
    }
  }
  return best;
}

// Turns a freehand stroke into an ink line, or null if it's too short to
// be one (a tap). `others` are the lines already on the page, which a
// loose end can snap onto, as it can onto the edge of a `page` this size.
export function shapeLine(raw: Point[], options: InkOptions, others: InkLine[] = [], page?: Size): InkLine | null {
  const { tolerance, smoothing, closeGap, snapGap } = options;
  const length = pathLength(raw);
  if (raw.length < 2 || length < Math.max(closeGap, tolerance * 4)) return null;

  const step = Math.max(tolerance, smoothing / 4);
  let points = resample(raw, step);
  // Closed when the ends meet, and the stroke goes somewhere in between
  // (not a short back-and-forth scribble).
  const closed = dist(raw[0], raw[raw.length - 1]) <= closeGap && length > closeGap * 3;
  if (closed && points.length > 2 && dist(points[0], points[points.length - 1]) < step) points.pop();
  points = smooth(points, Math.round(smoothing / step), closed);

  if (closed) {
    // Simplify a loop as an open line from its first point round to it again.
    const loop = simplify([...points, points[0]], tolerance);
    loop.pop();
    return loop.length >= 3 ? { points: densify(loop, Math.max(smoothing * 3, tolerance * 8), true), closed: true } : null;
  }

  // Loose ends join the nearest line within reach, or the stroke's own
  // body (drawing a "P" or a "6"), skipping the stretch next to the end.
  const near = 2 * snapGap;
  const lines = others.map((l) => flattenLine(l, Math.max(step, 2)));
  if (page) {
    const { width: w, height: h } = page;
    lines.push([{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }, { x: 0, y: 0 }]);
  }
  let along = 0;
  let head = points.length;
  for (let i = 1; i < points.length; i++) {
    along += dist(points[i - 1], points[i]);
    if (along > near) {
      head = i;
      break;
    }
  }
  along = 0;
  let tail = 0;
  for (let i = points.length - 2; i >= 0; i--) {
    along += dist(points[i + 1], points[i]);
    if (along > near) {
      tail = i + 1;
      break;
    }
  }
  const start = points[0];
  const end = points[points.length - 1];
  const startSnap = nearestOn(start, [...lines, points.slice(head)], snapGap);
  const endSnap = nearestOn(end, [...lines, points.slice(0, tail)], snapGap);
  if (startSnap && dist(startSnap, start) > 0.5) points.unshift(startSnap);
  if (endSnap && dist(endSnap, end) > 0.5) points.push(endSnap);

  return { points: densify(simplify(points, tolerance), Math.max(smoothing * 3, tolerance * 8), false), closed: false };
}

interface Segment {
  from: Point;
  c1: Point;
  c2: Point;
  to: Point;
}

// The line as cubic Bézier segments: a centripetal Catmull-Rom spline
// (alpha 0.5) through its points. An open line's missing neighbours at
// the ends are mirrored, so it leaves each end heading straight on.
export function segments(line: InkLine): Segment[] {
  const p = line.points;
  const n = p.length;
  if (n < 2) return [];
  const at = (i: number): Point => {
    if (line.closed) return p[((i % n) + n) % n];
    if (i < 0) return { x: 2 * p[0].x - p[1].x, y: 2 * p[0].y - p[1].y };
    if (i >= n) return { x: 2 * p[n - 1].x - p[n - 2].x, y: 2 * p[n - 1].y - p[n - 2].y };
    return p[i];
  };
  const count = line.closed ? n : n - 1;
  const out: Segment[] = [];
  for (let i = 0; i < count; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    // Squared "distances" are the chord lengths, as alpha is 0.5.
    const d1 = Math.sqrt(dist(p0, p1));
    const d2 = Math.sqrt(dist(p1, p2));
    const d3 = Math.sqrt(dist(p2, p3));
    const c1 =
      d1 < 1e-6 || d2 < 1e-6
        ? p1
        : {
            x: (d1 * d1 * p2.x - d2 * d2 * p0.x + (2 * d1 * d1 + 3 * d1 * d2 + d2 * d2) * p1.x) / (3 * d1 * (d1 + d2)),
            y: (d1 * d1 * p2.y - d2 * d2 * p0.y + (2 * d1 * d1 + 3 * d1 * d2 + d2 * d2) * p1.y) / (3 * d1 * (d1 + d2)),
          };
    const c2 =
      d3 < 1e-6 || d2 < 1e-6
        ? p2
        : {
            x: (d3 * d3 * p1.x - d2 * d2 * p3.x + (2 * d3 * d3 + 3 * d3 * d2 + d2 * d2) * p2.x) / (3 * d3 * (d3 + d2)),
            y: (d3 * d3 * p1.y - d2 * d2 * p3.y + (2 * d3 * d3 + 3 * d3 * d2 + d2 * d2) * p2.y) / (3 * d3 * (d3 + d2)),
          };
    out.push({ from: p1, c1, c2, to: p2 });
  }
  return out;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

// SVG path data for the line.
export function pathData(line: InkLine): string {
  const segs = segments(line);
  if (segs.length === 0) return '';
  const pt = (q: Point) => `${r2(q.x)} ${r2(q.y)}`;
  const parts = [`M${pt(segs[0].from)}`];
  for (const s of segs) parts.push(`C${pt(s.c1)} ${pt(s.c2)} ${pt(s.to)}`);
  if (line.closed) parts.push('Z');
  return parts.join(' ');
}

// The drawn line as a polyline, with points about `step` apart.
export function flattenLine(line: InkLine, step: number): Point[] {
  const segs = segments(line);
  if (segs.length === 0) return line.points.slice();
  const out: Point[] = [segs[0].from];
  for (const { from, c1, c2, to } of segs) {
    const n = Math.max(1, Math.ceil((dist(from, c1) + dist(c1, c2) + dist(c2, to)) / step));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const u = 1 - t;
      out.push({
        x: u * u * u * from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * to.x,
        y: u * u * u * from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * to.y,
      });
    }
  }
  return out;
}

// The area the drawn line covers at `width`, in whole pixels.
export function lineBounds(line: InkLine, width: number): Rect {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of flattenLine(line, 4)) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  const pad = width / 2 + 2;
  const x = Math.floor(x0 - pad);
  const y = Math.floor(y0 - pad);
  return { x, y, width: Math.ceil(x1 + pad) - x, height: Math.ceil(y1 + pad) - y };
}
