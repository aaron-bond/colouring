import { INK_SCREEN, InkLine, flattenLine, inkOptions, lineBounds, pathData, resample, shapeLine, simplify, smooth } from './ink';
import { Point } from './viewport';

const OPTIONS = inkOptions(1);

// A wobbly freehand circle: radius r about (cx, cy), with jitter, from
// angle `from` round to `to` (radians).
function circle(cx: number, cy: number, r: number, from = 0, to = Math.PI * 2, jitter = 2): Point[] {
  const out: Point[] = [];
  const n = Math.ceil((Math.abs(to - from) * r) / 3);
  for (let i = 0; i <= n; i++) {
    const a = from + ((to - from) * i) / n;
    const w = jitter * Math.sin(i * 1.7) * Math.cos(i * 0.9);
    out.push({ x: cx + (r + w) * Math.cos(a), y: cy + (r + w) * Math.sin(a) });
  }
  return out;
}

function line(a: Point, b: Point, step = 3, jitter = 0): Point[] {
  const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step);
  return Array.from({ length: n + 1 }, (_, i) => ({
    x: a.x + ((b.x - a.x) * i) / n,
    y: a.y + ((b.y - a.y) * i) / n + jitter * Math.sin(i * 2.3),
  }));
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

describe('ink lines', () => {
  it('resamples evenly, keeping both ends', () => {
    const out = resample([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 2);
    expect(out[0]).toEqual({ x: 0, y: 0 });
    expect(out[out.length - 1]).toEqual({ x: 10, y: 10 });
    for (let i = 1; i < out.length - 1; i++) expect(dist(out[i - 1], out[i])).toBeLessThanOrEqual(2.0001);
    expect(out.length).toBe(11);
  });

  it('smooths an open line without moving its ends', () => {
    const zigzag = Array.from({ length: 21 }, (_, i) => ({ x: i, y: i % 2 ? 1 : -1 }));
    const out = smooth(zigzag, 2, false);
    expect(out[0]).toEqual(zigzag[0]);
    expect(out[20]).toEqual(zigzag[20]);
    for (let i = 3; i < 18; i++) expect(Math.abs(out[i].y)).toBeLessThan(0.3);
  });

  it('keeps only the points it needs', () => {
    expect(simplify(line({ x: 0, y: 0 }, { x: 300, y: 0 }), 1)).toEqual([
      { x: 0, y: 0 },
      { x: 300, y: 0 },
    ]);
    const corner = [...line({ x: 0, y: 0 }, { x: 100, y: 0 }), ...line({ x: 100, y: 0 }, { x: 100, y: 100 }).slice(1)];
    expect(simplify(corner, 1)).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]);
  });

  it('turns a wobbly loop into a smooth closed line close to the stroke', () => {
    const raw = circle(500, 400, 150, 0, Math.PI * 2 - 0.12);
    const shaped = shapeLine(raw, OPTIONS)!;
    expect(shaped.closed).toBe(true);
    // Fewer points than were drawn.
    expect(shaped.points.length).toBeLessThan(raw.length / 2);
    // The drawn line stays near the circle.
    for (const p of flattenLine(shaped, 3)) expect(Math.abs(dist(p, { x: 500, y: 400 }) - 150)).toBeLessThan(5);
    expect(pathData(shaped)).toMatch(/^M[\d. ]+( C[\d. ]+)+ Z$/);
  });

  it('leaves a line that doesn’t come back open, and steadies a shaky one', () => {
    const shaped = shapeLine(line({ x: 100, y: 100 }, { x: 700, y: 100 }, 3, 2), OPTIONS)!;
    expect(shaped.closed).toBe(false);
    for (const p of flattenLine(shaped, 3)) {
      expect(Math.abs(p.y - 100)).toBeLessThan(p.x > 130 && p.x < 670 ? 1 : 2.5);
    }
    expect(shaped.points[0].x).toBeCloseTo(100, 0);
    expect(shaped.points[shaped.points.length - 1].x).toBeCloseTo(700, 0);
  });

  it('works with smoothing turned off', () => {
    const shaped = shapeLine(line({ x: 100, y: 100 }, { x: 700, y: 100 }, 3, 2), inkOptions(1, { ...INK_SCREEN, smoothing: 0 }))!;
    expect(shaped.points.length).toBeGreaterThan(2);
  });

  it('ignores a tap or a tiny scribble', () => {
    expect(shapeLine([{ x: 5, y: 5 }], OPTIONS)).toBeNull();
    expect(shapeLine(line({ x: 5, y: 5 }, { x: 12, y: 5 }, 1), OPTIONS)).toBeNull();
  });

  it('joins a loose end onto a line it nearly reaches', () => {
    const wall: InkLine = { points: [{ x: 100, y: 500 }, { x: 900, y: 500 }], closed: false };
    // Stops 15 px short of the wall.
    const shaped = shapeLine(line({ x: 400, y: 200 }, { x: 400, y: 485 }), OPTIONS, [wall])!;
    const end = shaped.points[shaped.points.length - 1];
    expect(end.y).toBeCloseTo(500, 1);
    expect(end.x).toBeCloseTo(400, 0);
    // Too far away: left alone.
    const far = shapeLine(line({ x: 400, y: 200 }, { x: 400, y: 440 }), OPTIONS, [wall])!;
    expect(far.points[far.points.length - 1].y).toBeCloseTo(440, 0);
  });

  it('joins a loose end onto the edge of the page', () => {
    const page = { width: 1000, height: 800 };
    // A horizon from 12 px in from the left to 15 px short of the right.
    const shaped = shapeLine(line({ x: 12, y: 400 }, { x: 985, y: 420 }), OPTIONS, [], page)!;
    expect(shaped.points[0]).toEqual({ x: 0, y: expect.closeTo(400, 0) });
    expect(shaped.points[shaped.points.length - 1]).toEqual({ x: 1000, y: expect.closeTo(420, 0) });
  });

  it('joins a loose end onto its own stroke, as in a "6"', () => {
    // Down, then curling round to stop just short of its own stem.
    const stem = line({ x: 300, y: 100 }, { x: 300, y: 500 });
    const curl = circle(380, 500, 80, Math.PI, Math.PI - Math.PI * 1.9, 0);
    const shaped = shapeLine([...stem, ...curl.slice(1)], OPTIONS)!;
    expect(shaped.closed).toBe(false);
    const end = shaped.points[shaped.points.length - 1];
    expect(Math.abs(end.x - 300)).toBeLessThan(1);
  });

  it('measures the area a line covers', () => {
    const r = lineBounds({ points: [{ x: 10, y: 20 }, { x: 110, y: 20 }], closed: false }, 8);
    expect(r.x).toBeLessThanOrEqual(4);
    expect(r.y).toBeLessThanOrEqual(14);
    expect(r.x + r.width).toBeGreaterThanOrEqual(116);
    expect(r.y + r.height).toBeGreaterThanOrEqual(26);
  });
});
