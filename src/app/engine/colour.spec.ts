import {
  HARMONIES,
  colourName,
  hashHex,
  hexToHsv,
  hexToOklch,
  hexToRgb,
  hsvToHex,
  oklchToHex,
  rgbToHex,
  seededRandom,
  suggestPalette,
  withRecent,
} from './colour';

describe('colour', () => {
  it('converts between hex, RGB and HSV', () => {
    expect(hexToRgb('#F03E3E')).toEqual([240, 62, 62]);
    expect(rgbToHex(240, 62, 62)).toBe('#F03E3E');
    expect(hexToHsv('#FF0000')).toEqual({ h: 0, s: 1, v: 1 });
    expect(hsvToHex({ h: 120, s: 1, v: 1 })).toBe('#00FF00');
    expect(hsvToHex({ h: 240, s: 0.5, v: 0.5 })).toBe('#404080');
    for (const hex of ['#F03E3E', '#20C997', '#7950F2', '#FFE8A3', '#2B2622', '#FFFFFF', '#000000']) {
      expect(hsvToHex(hexToHsv(hex))).toBe(hex);
    }
  });

  it('names mixed colours in everyday words', () => {
    expect(colourName('#FF0000')).toBe('red');
    expect(colourName('#339AF0')).toBe('blue');
    expect(colourName('#BFDBFE')).toBe('pale blue');
    expect(colourName('#14532D')).toBe('deep green');
    expect(colourName('#8B5A2B')).toBe('brown');
    expect(colourName('#808080')).toBe('grey');
    expect(colourName('#FFFFFF')).toBe('white');
    expect(colourName('#000000')).toBe('black');
    expect(colourName('#F06595')).toBe('pink');
  });

  it('keeps recent colours newest first, without repeats', () => {
    let r: string[] = [];
    for (const c of ['#111111', '#222222', '#111111', '#333333']) r = withRecent(r, c, 3);
    expect(r).toEqual(['#333333', '#111111', '#222222']);
    expect(withRecent(['#ABCDEF'], '#abcdef')).toEqual(['#ABCDEF']);
  });

  it('converts to and from OKLCH', () => {
    const white = hexToOklch('#FFFFFF');
    expect(white.l).toBeCloseTo(1, 3);
    expect(white.c).toBeLessThan(0.001);
    expect(hexToOklch('#000000').l).toBeCloseTo(0, 3);
    // Reference value for pure red: oklch(0.628 0.2577 29.23).
    const red = hexToOklch('#FF0000');
    expect(red.l).toBeCloseTo(0.628, 3);
    expect(red.c).toBeCloseTo(0.2577, 3);
    expect(red.h).toBeCloseTo(29.23, 1);
    for (const hex of ['#F03E3E', '#20C997', '#7950F2', '#FFE8A3', '#2B2622', '#FFFFFF', '#000000', '#339AF0']) {
      expect(oklchToHex(hexToOklch(hex))).toBe(hex);
    }
  });

  it('brings colours the screen cannot show back into range, keeping lightness and hue', () => {
    const hex = oklchToHex({ l: 0.9, c: 0.35, h: 270 });
    const back = hexToOklch(hex);
    expect(back.l).toBeCloseTo(0.9, 2);
    expect(Math.abs(back.h - 270)).toBeLessThan(3);
    expect(back.c).toBeLessThan(0.35);
  });

  describe('suggested palettes', () => {
    const bases = ['#F03E3E', '#20C997', '#7950F2', '#FFE8A3', '#2B2622', '#808080', '#FFFFFF', '#000000', '#339AF0'];

    it('always include the picked colour, with a light, a dark and a muted colour', () => {
      for (const base of bases) {
        for (let seed = 1; seed <= 40; seed++) {
          const p = suggestPalette(base, seededRandom(seed));
          expect(p.base).toBe(base);
          expect(p.colours).toContain(base);
          expect(p.colours.length).toBeGreaterThanOrEqual(4);
          expect(new Set(p.colours).size).toBe(p.colours.length);
          for (const c of p.colours) expect(c).toMatch(/^#[0-9A-F]{6}$/);
          const lch = p.colours.map(hexToOklch);
          expect(Math.max(...lch.map((c) => c.l))).toBeGreaterThan(0.85);
          expect(Math.min(...lch.map((c) => c.l))).toBeLessThan(0.45);
          // Light to dark.
          for (let i = 1; i < lch.length; i++) expect(lch[i].l).toBeLessThanOrEqual(lch[i - 1].l + 0.03);
        }
      }
    });

    it('use the harmony’s hues, not just shades of the picked one', () => {
      // Opposites from a strong blue contain a warm colour.
      let found = false;
      for (let seed = 1; seed <= 200 && !found; seed++) {
        const p = suggestPalette('#339AF0', seededRandom(seed));
        if (p.harmony !== 'complementary') continue;
        found = true;
        const blue = hexToOklch('#339AF0').h;
        const opposite = p.colours.map(hexToOklch).filter((c) => c.c > 0.04 && Math.abs(((c.h - blue + 540) % 360) - 180) < 20);
        expect(opposite.length).toBeGreaterThan(0);
      }
      expect(found).toBe(true);
    });

    it('give greys some colour', () => {
      const p = suggestPalette('#808080', seededRandom(3));
      expect(p.colours.filter((c) => hexToOklch(c).c > 0.05).length).toBeGreaterThanOrEqual(2);
    });

    it('are the same for the same seed, and vary with it', () => {
      const seed = hashHex('#F03E3E');
      expect(suggestPalette('#F03E3E', seededRandom(seed))).toEqual(suggestPalette('#f03e3e', seededRandom(seed)));
      const all = new Set(Array.from({ length: 10 }, (_, i) => suggestPalette('#F03E3E', seededRandom(i + 1)).colours.join()));
      expect(all.size).toBeGreaterThan(5);
      const harmonies = new Set(Array.from({ length: 50 }, (_, i) => suggestPalette('#F03E3E', seededRandom(i + 1)).harmony));
      expect(harmonies.size).toBe(HARMONIES.length);
    });
  });
});
