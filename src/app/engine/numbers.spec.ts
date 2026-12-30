import { COVERED_ALPHA, NumberSheet, coveredSpots, parseSheet, scaleToShow, spotsFor } from './numbers';

const SHEET: NumberSheet = {
  viewBox: [-300, -300, 600, 600],
  palette: [
    { name: 'sky', hex: '#A5D8FF' },
    { name: 'marigold', hex: '#FCC419' },
  ],
  spots: [
    { x: 0, y: 0, n: 1, r: 90 },
    { x: 150, y: -150, n: 2, r: 3 },
  ],
};

describe('paint by numbers', () => {
  it('accepts a sheet, and refuses anything else', () => {
    expect(parseSheet(JSON.parse(JSON.stringify(SHEET)))).toEqual(SHEET);
    expect(() => parseSheet({})).toThrow();
    expect(() => parseSheet({ ...SHEET, palette: [] })).toThrow();
    expect(() => parseSheet({ ...SHEET, palette: [{ name: 'x', hex: 'red' }] })).toThrow();
    // A number past the end of the palette.
    expect(() => parseSheet({ ...SHEET, spots: [{ x: 0, y: 0, n: 3, r: 1 }] })).toThrow();
    expect(() => parseSheet({ ...SHEET, spots: [{ x: 0, y: 0, n: 0, r: 1 }] })).toThrow();
  });

  it('places spots on the document, from the viewBox', () => {
    const spots = spotsFor(SHEET, { width: 3072, height: 3072 });
    expect(spots[0]).toEqual({ x: 1536, y: 1536, n: 1, room: 90 * 5.12 });
    expect(spots[1].x).toBeCloseTo(2304);
    expect(spots[1].y).toBeCloseTo(768);
  });

  it('shows a number once its area has room for it on screen', () => {
    const [big, small] = spotsFor(SHEET, { width: 600, height: 600 });
    // The big area fits its number even zoomed right out; the small one
    // needs zooming in to 3x.
    expect(scaleToShow(big)).toBeLessThan(0.2);
    expect(scaleToShow(small)).toBeCloseTo(3);
  });

  it('a number goes once colour covers its spot, whatever the colour', () => {
    const spots = spotsFor(SHEET, { width: 600, height: 600 });
    const alpha = new Map([['300,300', 255]]);
    const at = (x: number, y: number) => alpha.get(`${x},${y}`) ?? 0;
    expect([...coveredSpots(spots, at)]).toEqual([1, 0]);
    alpha.set('450,150', COVERED_ALPHA - 1);
    expect([...coveredSpots(spots, at)]).toEqual([1, 0]);
    alpha.set('450,150', COVERED_ALPHA);
    expect([...coveredSpots(spots, at)]).toEqual([1, 1]);
  });
});
