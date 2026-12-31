import { Page, expect, test } from '@playwright/test';

// Drives the colouring screen with synthetic pointer events (pen, touch,
// mouse), so the input rules run in real browser engines: Playwright
// can't produce real stylus or multi-touch input, but the handlers only
// see PointerEvents either way.

type PointerKind = 'pen' | 'touch' | 'mouse';

async function pointer(page: Page, type: string, kind: PointerKind, id: number, x: number, y: number, pressure = 0.7) {
  await page.locator('.stage').evaluate(
    (el, a) => {
      const rect = el.getBoundingClientRect();
      el.dispatchEvent(
        new PointerEvent(a.type, {
          bubbles: true,
          cancelable: true,
          pointerId: a.id,
          pointerType: a.kind,
          isPrimary: true,
          button: a.type === 'pointermove' ? -1 : 0,
          buttons: a.type === 'pointerup' ? 0 : 1,
          pressure: a.kind === 'pen' ? a.pressure : 0.5,
          clientX: rect.left + a.x,
          clientY: rect.top + a.y,
        }),
      );
    },
    { type, kind, id, x, y, pressure },
  );
}

async function stroke(
  page: Page,
  kind: PointerKind,
  id: number,
  from: [number, number],
  to: [number, number],
  pressure = 0.7,
) {
  await pointer(page, 'pointerdown', kind, id, ...from, pressure);
  for (let i = 1; i <= 20; i++) {
    const t = i / 20;
    await pointer(page, 'pointermove', kind, id, from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, pressure);
  }
  await pointer(page, 'pointerup', kind, id, ...to, pressure);
}

// Counts non-transparent pixels on the committed colour layer.
async function paintedPixels(page: Page): Promise<number> {
  return page.locator('canvas.colour').evaluate((c: HTMLCanvasElement) => {
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
    return n;
  });
}

// Counts opaque pixels on the fill layer.
async function filledPixels(page: Page): Promise<number> {
  return page.locator('canvas.fill').evaluate((c: HTMLCanvasElement) => {
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] === 255) n++;
    return n;
  });
}

// The middle of the page on screen, in stage coordinates.
async function pageCentre(page: Page): Promise<[number, number]> {
  const stage = (await page.locator('.stage').boundingBox())!;
  const box = (await page.locator('.page').boundingBox())!;
  return [box.x - stage.x + box.width / 2, box.y - stage.y + box.height / 2];
}

async function tap(page: Page, kind: PointerKind, x: number, y: number) {
  await pointer(page, 'pointerdown', kind, 1, x, y);
  await pointer(page, 'pointerup', kind, 1, x, y);
}

async function pageTransform(page: Page): Promise<string> {
  return page.locator('.page').evaluate((el: HTMLElement) => el.style.transform);
}

async function stageCentre(page: Page): Promise<[number, number]> {
  const box = (await page.locator('.stage').boundingBox())!;
  return [box.width / 2, box.height / 2];
}

async function open(page: Page, pictureId: string) {
  await page.goto(`#/colour/new/${pictureId}`);
  await expect(page.locator('.page')).toHaveClass(/ready/);
  await expect(page.locator('.page')).toHaveAttribute('style', /scale/);
}

test('the library lists the pictures and opens one', async ({ page }) => {
  await page.goto('');
  await page.getByRole('link', { name: /Tulips/ }).click();
  await expect(page).toHaveURL(/#\/colour\/new\/tulips$/);
  await expect(page.locator('.page')).toHaveClass(/ready/);
  // Portrait art makes a portrait document (2048 long side, 3:4).
  const size = await page.locator('canvas.colour').evaluate((c: HTMLCanvasElement) => [c.width, c.height]);
  expect(size).toEqual([1536, 2048]);
});

test('every picture in the catalogue opens at its document size', async ({ page }) => {
  // One plate after another, through the library: longer than most tests.
  test.setTimeout(90_000);
  const expected: Record<string, [number, number]> = {
    'lotus-mandala': [3072, 3072],
    tulips: [1536, 2048],
    butterfly: [2048, 2048],
    'princess-castle': [1536, 2048],
    'moon-and-stars': [2048, 1536],
    blank: [2048, 1536],
    'potion-bottle': [2048, 2048],
    toadstools: [2048, 2048],
    'treasure-chest': [2048, 2048],
    'faceted-fox': [2048, 2048],
    mermaid: [1536, 2048],
    'toadstool-house': [1536, 2048],
    'crystal-cluster': [1536, 2048],
    sunflower: [1536, 2048],
    'water-lily': [2048, 2048],
    'flower-jar': [1536, 2048],
    'cactus-flower': [1536, 2048],
    'flower-pot': [2048, 2048],
  };
  for (const [id, size] of Object.entries(expected)) {
    // Tap the plate in the library, as in the app: going straight from
    // one picture's URL to another's would keep the same screen.
    await page.goto('');
    await page.locator(`a.plate[href$="/colour/new/${id}"]`).click();
    await expect(page.locator('.page')).toHaveClass(/ready/);
    expect(await page.locator('canvas.colour').evaluate((c: HTMLCanvasElement) => [c.width, c.height])).toEqual(size);
  }
});

test('the index tabs filter the plates', async ({ page }) => {
  await page.goto('');
  await expect(page.getByRole('link', { name: /Tulips/ })).toBeVisible();
  await page.getByRole('link', { name: 'Mandalas' }).click();
  await expect(page).toHaveURL(/category=mandalas/);
  await expect(page.getByRole('heading', { name: 'Mandalas' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Lotus mandala/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Tulips/ })).toHaveCount(0);
  // Tapping the open tab again shows every plate.
  await page.getByRole('link', { name: 'Mandalas' }).click();
  await expect(page.getByRole('link', { name: /Tulips/ })).toBeVisible();
});

test('an unknown picture goes back to the library', async ({ page }) => {
  await page.goto('#/colour/new/no-such-picture');
  await expect(page).toHaveURL(/#\/$/);
});

test.describe('on the colouring screen', () => {
  test.beforeEach(async ({ page }) => open(page, 'lotus-mandala'));

  test('a pen stroke is committed and can be undone and redone', async ({ page }) => {
    const [cx, cy] = await stageCentre(page);
    await stroke(page, 'pen', 1, [cx - 100, cy], [cx + 100, cy + 40]);
    const painted = await paintedPixels(page);
    expect(painted).toBeGreaterThan(1000);

    await page.getByRole('button', { name: 'Undo' }).click();
    expect(await paintedPixels(page)).toBe(0);
    await page.getByRole('button', { name: 'Redo' }).click();
    expect(await paintedPixels(page)).toBe(painted);

    await page.keyboard.press('Control+z');
    expect(await paintedPixels(page)).toBe(0);
    await page.keyboard.press('Control+Shift+z');
    expect(await paintedPixels(page)).toBe(painted);
  });

  test('pressing harder draws a wider line', async ({ page }) => {
    const [cx, cy] = await stageCentre(page);
    await page.getByRole('button', { name: 'Size 5' }).click();
    await stroke(page, 'pen', 1, [cx - 150, cy - 60], [cx + 150, cy - 60], 0.15);
    const light = await paintedPixels(page);
    await page.getByRole('button', { name: 'Undo' }).click();
    await stroke(page, 'pen', 2, [cx - 150, cy - 60], [cx + 150, cy - 60], 0.9);
    const hard = await paintedPixels(page);
    expect(hard).toBeGreaterThan(light * 1.6);
  });

  test('the eraser removes colour', async ({ page }) => {
    const [cx, cy] = await stageCentre(page);
    await stroke(page, 'pen', 1, [cx - 100, cy], [cx + 100, cy]);
    const before = await paintedPixels(page);
    await page.getByRole('button', { name: 'Eraser' }).click();
    await stroke(page, 'pen', 2, [cx - 100, cy], [cx + 100, cy]);
    expect(await paintedPixels(page)).toBeLessThan(before / 10);
  });

  test('palm rejection: once a pen is used, a finger pans instead of drawing', async ({ page }) => {
    const [cx, cy] = await stageCentre(page);
    await stroke(page, 'pen', 1, [cx, cy], [cx + 10, cy]);
    const painted = await paintedPixels(page);
    const before = await pageTransform(page);

    await stroke(page, 'touch', 2, [cx - 150, cy - 100], [cx - 50, cy]);
    expect(await paintedPixels(page)).toBe(painted);
    await expect.poll(() => pageTransform(page)).not.toBe(before);
  });

  test('a palm that lands before the pen leaves no paint', async ({ page }) => {
    const [cx, cy] = await stageCentre(page);
    // No pen seen yet, so the palm starts a finger stroke...
    await pointer(page, 'pointerdown', 'touch', 1, cx + 120, cy + 80);
    await pointer(page, 'pointermove', 'touch', 1, cx + 140, cy + 90);
    // ...which the pen cancels.
    await stroke(page, 'pen', 2, [cx - 100, cy], [cx - 60, cy]);
    await pointer(page, 'pointerup', 'touch', 1, cx + 140, cy + 90);
    const withPen = await paintedPixels(page);
    await page.getByRole('button', { name: 'Undo' }).click();
    expect(await paintedPixels(page)).toBe(0);
    expect(withPen).toBeGreaterThan(0);
  });

  test('without a pen, a finger draws', async ({ page }) => {
    const [cx, cy] = await stageCentre(page);
    await stroke(page, 'touch', 1, [cx - 100, cy], [cx + 100, cy]);
    expect(await paintedPixels(page)).toBeGreaterThan(1000);
  });

  test('a second finger turns a stroke into a pinch and leaves no paint', async ({ page }) => {
    const [cx, cy] = await stageCentre(page);
    const before = await pageTransform(page);
    await pointer(page, 'pointerdown', 'touch', 1, cx - 50, cy);
    await pointer(page, 'pointermove', 'touch', 1, cx - 60, cy);
    await pointer(page, 'pointerdown', 'touch', 2, cx + 50, cy);
    for (let i = 1; i <= 5; i++) {
      await pointer(page, 'pointermove', 'touch', 1, cx - 60 - i * 20, cy);
      await pointer(page, 'pointermove', 'touch', 2, cx + 50 + i * 20, cy);
    }
    await pointer(page, 'pointerup', 'touch', 1, cx - 160, cy);
    await pointer(page, 'pointerup', 'touch', 2, cx + 150, cy);

    expect(await paintedPixels(page)).toBe(0);
    await expect.poll(() => pageTransform(page)).not.toBe(before);
  });

  test('choosing a paint switches back from the eraser', async ({ page }) => {
    await page.getByRole('button', { name: 'Eraser' }).click();
    await page.getByRole('button', { name: 'sky', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Pencil' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('img', { name: 'Current colour: sky' })).toBeVisible();
  });

  test('leaving with colour on the page asks first', async ({ page }) => {
    // Nothing drawn: no question.
    await page.getByRole('link', { name: 'Back to the guide' }).click();
    await expect(page).toHaveURL(/#\/$/);
    await open(page, 'lotus-mandala');

    const [cx, cy] = await stageCentre(page);
    await stroke(page, 'pen', 1, [cx - 100, cy], [cx + 100, cy]);
    await page.getByRole('link', { name: 'Back to the guide' }).click();
    const dialog = page.getByRole('dialog', { name: 'Leave this plate?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Keep colouring' }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/colour\/new\/lotus-mandala/);
    expect(await paintedPixels(page)).toBeGreaterThan(1000);

    await page.getByRole('link', { name: 'Back to the guide' }).click();
    await dialog.getByRole('button', { name: 'Leave' }).click();
    await expect(page).toHaveURL(/#\/$/);
  });

  test('finishing shows the picture to download, and colouring can carry on', async ({ page }) => {
    const [cx, cy] = await stageCentre(page);
    await stroke(page, 'pen', 1, [cx - 100, cy], [cx + 100, cy]);
    const painted = await paintedPixels(page);
    await page.getByRole('button', { name: 'Finished' }).click();
    const finished = page.getByRole('dialog', { name: 'Lovely work!' });
    await expect(finished).toBeVisible();
    // Flattening two full-size layers to PNG is slow under parallel load.
    await expect(finished.getByRole('img', { name: /Your coloured Lotus mandala/ })).toBeVisible({ timeout: 15_000 });

    const downloading = page.waitForEvent('download');
    await finished.getByRole('button', { name: /Download PNG/ }).click();
    const file = await downloading;
    expect(file.suggestedFilename()).toBe('lotus-mandala.png');
    await expect(page.getByRole('status')).toContainText('downloaded');

    await finished.getByRole('button', { name: 'Keep colouring' }).click();
    await expect(finished).toBeHidden();
    expect(await paintedPixels(page)).toBe(painted);

    // From Finished, going back to the guide doesn't ask again.
    await page.getByRole('button', { name: 'Finished' }).click();
    await finished.getByRole('button', { name: 'Back to the guide' }).click();
    await expect(page).toHaveURL(/#\/$/);
  });

  test('resizing (rotating) keeps the colour and refits the page', async ({ page }) => {
    const [cx, cy] = await stageCentre(page);
    await stroke(page, 'pen', 1, [cx - 100, cy], [cx + 100, cy]);
    const painted = await paintedPixels(page);
    const before = await pageTransform(page);
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.height, height: size.width });
    await expect.poll(() => pageTransform(page)).not.toBe(before);
    expect(await paintedPixels(page)).toBe(painted);
  });
});

test.describe('the paint brush', () => {
  // The highest alpha on the colour layer.
  const maxAlpha = (page: Page) =>
    page.locator('canvas.colour').evaluate((c: HTMLCanvasElement) => {
      const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let max = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > max) max = data[i];
      return max;
    });

  test('lays even, see-through colour that only deepens with a second stroke', async ({ page }) => {
    await open(page, 'blank');
    await page.getByRole('button', { name: 'Paint', exact: true }).click();
    const [cx, cy] = await pageCentre(page);
    // Back and forth over the same line in one stroke.
    await pointer(page, 'pointerdown', 'pen', 1, cx - 100, cy);
    for (let i = 1; i <= 20; i++) await pointer(page, 'pointermove', 'pen', 1, cx - 100 + i * 10, cy);
    for (let i = 1; i <= 20; i++) await pointer(page, 'pointermove', 'pen', 1, cx + 100 - i * 10, cy);
    await pointer(page, 'pointerup', 'pen', 1, cx - 100, cy);
    // One stroke never goes past the brush's opacity (0.55), however it overlaps.
    const one = await maxAlpha(page);
    expect(one).toBeGreaterThan(0.5 * 255);
    expect(one).toBeLessThan(0.6 * 255);
    // The wet layer is put back to normal for the next stroke.
    await expect(page.locator('canvas.wet')).not.toHaveAttribute('style', /opacity/);

    await stroke(page, 'pen', 1, [cx, cy - 100], [cx, cy + 100]);
    expect(await maxAlpha(page)).toBeGreaterThan(0.75 * 255);
    await page.getByRole('button', { name: 'Undo' }).click();
    expect(await maxAlpha(page)).toBe(one);
  });

  test('the marker lays solid colour in one stroke, even from a finger', async ({ page }) => {
    await open(page, 'blank');
    await page.getByRole('button', { name: 'Marker' }).click();
    const [cx, cy] = await pageCentre(page);
    await stroke(page, 'touch', 1, [cx - 100, cy], [cx + 100, cy]);
    expect(await maxAlpha(page)).toBe(255);
    await expect(page.locator('canvas.wet')).not.toHaveAttribute('style', /opacity/);
  });
});

test.describe('tap-to-fill', () => {
  test('fills the shape under a tap, behind the pencil, as one undo step', async ({ page }) => {
    await open(page, 'lotus-mandala');
    await page.getByRole('button', { name: 'Fill', exact: true }).click();
    const [cx, cy] = await pageCentre(page);
    await tap(page, 'pen', cx, cy);
    // The mandala's centre circle: some of the page, nowhere near all.
    await expect.poll(() => filledPixels(page)).toBeGreaterThan(5000);
    const filled = await filledPixels(page);
    expect(filled).toBeLessThan(3072 * 3072 * 0.05);
    expect(await paintedPixels(page)).toBe(0);

    // Filling again recolours the same shape.
    await page.getByRole('button', { name: 'sky', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Fill', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await tap(page, 'pen', cx, cy);
    const centre = () =>
      page.locator('canvas.fill').evaluate((c: HTMLCanvasElement) => [
        ...c.getContext('2d')!.getImageData(c.width / 2, c.height / 2, 1, 1).data,
      ]);
    await expect.poll(centre).toEqual([0x33, 0x9a, 0xf0, 255]);
    expect(await filledPixels(page)).toBe(filled);

    await page.getByRole('button', { name: 'Undo' }).click();
    await page.getByRole('button', { name: 'Undo' }).click();
    expect(await filledPixels(page)).toBe(0);
    await page.getByRole('button', { name: 'Redo' }).click();
    expect(await filledPixels(page)).toBe(filled);
  });

  // Details that were once single lines are shapes with room to colour:
  // a tap fills just the detail, not the sky around it.
  // [picture, tap x, y, document width, a point the fill must reach]
  for (const [picture, x, y, docWidth, reach] of [
    ['tulips', 287, 125, 1536, null], // a sun ray
    // The planet's ring, which must run on round its end, off the planet.
    ['moon-and-stars', 1480, 796, 2048, [1583, 736]],
    ['princess-castle', 768, 230, 1536, null], // the middle flagpole
    ['butterfly', 922, 380, 2048, null], // an antenna
  ] as const) {
    test(`a detail in ${picture} can be filled on its own`, async ({ page }) => {
      await open(page, picture);
      await page.getByRole('button', { name: 'Fill', exact: true }).click();
      const stage = (await page.locator('.stage').boundingBox())!;
      const box = (await page.locator('.page').boundingBox())!;
      const k = box.width / docWidth;
      await tap(page, 'pen', box.x - stage.x + x * k, box.y - stage.y + y * k);
      await expect.poll(() => filledPixels(page)).toBeGreaterThan(300);
      expect(await filledPixels(page)).toBeLessThan(20_000);
      if (reach) {
        const alpha = await page
          .locator('canvas.fill')
          .evaluate((c: HTMLCanvasElement, [px, py]) => c.getContext('2d')!.getImageData(px, py, 1, 1).data[3], reach);
        expect(alpha).toBe(255);
      }
    });
  }

  test('a drag with fill does nothing', async ({ page }) => {
    await open(page, 'lotus-mandala');
    await page.getByRole('button', { name: 'Fill', exact: true }).click();
    const [cx, cy] = await pageCentre(page);
    await stroke(page, 'pen', 1, [cx - 100, cy], [cx + 100, cy]);
    await page.waitForTimeout(300);
    expect(await filledPixels(page)).toBe(0);
    expect(await paintedPixels(page)).toBe(0);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  test('the blank page fills edge to edge, and the eraser clears fills', async ({ page }) => {
    await open(page, 'blank');
    await page.getByRole('button', { name: 'Fill', exact: true }).click();
    const [cx, cy] = await pageCentre(page);
    await tap(page, 'mouse', cx, cy);
    await expect.poll(() => filledPixels(page)).toBe(2048 * 1536);

    await page.getByRole('button', { name: 'Eraser' }).click();
    await stroke(page, 'pen', 1, [cx - 100, cy], [cx + 100, cy]);
    expect(await filledPixels(page)).toBeLessThan(2048 * 1536 - 1000);
    await page.getByRole('button', { name: 'Undo' }).click();
    expect(await filledPixels(page)).toBe(2048 * 1536);
  });
});

test.describe('the colour sheet', () => {
  test.beforeEach(async ({ page }) => open(page, 'lotus-mandala'));

  test('picks palette colours and mixed colours, and remembers the ones used', async ({ page }) => {
    const more = page.getByRole('button', { name: 'More colours' });
    await more.click();
    const sheet = page.getByRole('dialog', { name: 'More colours' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText('Recent')).toHaveCount(0);

    await sheet.getByRole('button', { name: 'powder blue' }).click();
    await expect(page.getByRole('img', { name: 'Current colour: powder blue' })).toBeVisible();

    // Mixing: the bottom-left of the shade square is black whatever the hue.
    const shade = sheet.getByRole('slider', { name: 'Shade' });
    const box = (await shade.boundingBox())!;
    await shade.evaluate((el, b) => {
      for (const type of ['pointerdown', 'pointerup']) {
        el.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerId: 9, pointerType: 'mouse', clientX: b.x + 1, clientY: b.y + b.height - 1 }),
        );
      }
    }, box);
    await expect(page.getByRole('img', { name: 'Current colour: black' })).toBeVisible();
    await sheet.getByRole('slider', { name: 'Hue' }).fill('120');
    await sheet.getByRole('button', { name: 'sand' }).click();

    // Touching the page puts the sheet away; using the colour remembers it.
    const [cx, cy] = await stageCentre(page);
    await stroke(page, 'pen', 1, [cx - 100, cy], [cx + 100, cy]);
    await expect(sheet).toBeHidden();
    await more.click();
    await expect(sheet.getByRole('button', { name: 'Recent: sand' })).toBeVisible();

    // The tin's own colours aren't repeated as recents.
    await page.getByRole('button', { name: 'sky', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await stroke(page, 'pen', 1, [cx - 100, cy + 40], [cx + 100, cy + 40]);
    await more.click();
    await expect(sheet.getByRole('button', { name: /^Recent:/ })).toHaveCount(1);
  });

  test('suggests a palette that goes with the colour, which stays put while it is tried', async ({ page }) => {
    await page.getByRole('button', { name: 'More colours' }).click();
    const sheet = page.getByRole('dialog', { name: 'More colours' });
    await sheet.getByRole('button', { name: 'powder blue' }).click();
    const row = sheet.getByRole('group', { name: 'Goes with' });
    await expect(row.getByText(/^Goes with powder blue/)).toBeVisible();
    const suggested = row.getByRole('button', { name: /^Suggested:/ });
    expect(await suggested.count()).toBeGreaterThanOrEqual(4);
    // The picked colour is one of them, and is shown as the current one.
    await expect(row.getByRole('button', { name: 'Suggested: powder blue' })).toHaveClass(/\bon\b/);

    const colours = () => suggested.evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor).join());
    const first = await colours();
    // Trying a suggested colour paints with it and keeps the palette.
    const other = row.getByRole('button', { name: /^Suggested:/ }).and(row.locator(':not(.on)')).first();
    const name = (await other.getAttribute('aria-label'))!.replace('Suggested: ', '');
    await other.click();
    await expect(page.getByRole('img', { name: `Current colour: ${name}` })).toBeVisible();
    expect(await colours()).toBe(first);
    await expect(row.getByText(/^Goes with powder blue/)).toBeVisible();

    // The shuffle gives another palette, built from the current colour.
    await row.getByRole('button', { name: 'Suggest another palette' }).click();
    await expect.poll(colours).not.toBe(first);
    await expect(row.getByText(new RegExp(`^Goes with ${name}`))).toBeVisible();
  });
});

test.describe('the debug readout', () => {
  test('is hidden until the gear is tapped', async ({ page }) => {
    await open(page, 'lotus-mandala');
    const readout = page.getByRole('button', { name: 'Copy diagnostics report' });
    await expect(readout).toHaveCount(0);
    await page.getByRole('button', { name: 'Diagnostics', exact: true }).click();
    await expect(readout).toBeVisible();
    await page.getByRole('button', { name: 'Diagnostics', exact: true }).click();
    await expect(readout).toHaveCount(0);
  });

  test('copies a report that logs strokes', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'clipboard permissions are Chromium-only in Playwright');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await open(page, 'lotus-mandala');
    await page.getByRole('button', { name: 'Diagnostics', exact: true }).click();
    const [cx, cy] = await stageCentre(page);
    await stroke(page, 'pen', 1, [cx - 100, cy], [cx + 100, cy], 0.4);
    await page.getByRole('button', { name: 'Copy diagnostics report' }).click();
    await expect(page.getByText(/copied \d+ lines/)).toBeVisible();
    const report = await page.evaluate(() => navigator.clipboard.readText());
    expect(report).toContain('## Device');
    expect(report).toMatch(/^# Colouring report · .+ · (desktop|tablet|phone) · /);
    expect(report).toMatch(/\ndevice: .+ · (desktop|tablet|phone)\n/);
    expect(report).toMatch(/stroke pencil by pen · \d+ samples/);
    expect(report).toContain('document 3072×3072');
  });

  test('a long diagonal stroke only stores the tiles it crosses', async ({ page }) => {
    await open(page, 'lotus-mandala');
    await page.getByRole('button', { name: 'Diagnostics', exact: true }).click();
    const box = (await page.locator('.stage').boundingBox())!;
    const pageBox = (await page.locator('.page').boundingBox())!;
    const from: [number, number] = [pageBox.x - box.x + 10, pageBox.y - box.y + 10];
    const to: [number, number] = [pageBox.x - box.x + pageBox.width - 10, pageBox.y - box.y + pageBox.height - 10];
    await stroke(page, 'pen', 1, from, to);
    // The bounding box would be the whole 3072² page: 36 MB.
    const undo = page.locator('dt', { hasText: 'undo' }).locator('xpath=following-sibling::dd[1]');
    await expect(undo).toContainText('1 steps');
    const mb = Number(/([\d.]+) MB/.exec((await undo.textContent())!)![1]);
    expect(mb).toBeLessThan(12);
  });
});

test.describe('ink lines on the blank page', () => {
  // A stroke through several points (stage coordinates), with a few
  // moves between each.
  async function drawPath(page: Page, points: [number, number][]) {
    await pointer(page, 'pointerdown', 'pen', 1, ...points[0]);
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1];
      const [bx, by] = points[i];
      for (let k = 1; k <= 4; k++) await pointer(page, 'pointermove', 'pen', 1, ax + ((bx - ax) * k) / 4, ay + ((by - ay) * k) / 4);
    }
    await pointer(page, 'pointerup', 'pen', 1, ...points[points.length - 1]);
  }

  // A wobbly circle, stopping `gap` screen px short of where it started.
  function circle(cx: number, cy: number, r: number, gap: number): [number, number][] {
    const end = Math.PI * 2 - gap / r;
    return Array.from({ length: 41 }, (_, i) => {
      const a = (end * i) / 40;
      const w = 2 * Math.sin(i * 1.9);
      return [cx + (r + w) * Math.cos(a), cy + (r + w) * Math.sin(a)] as [number, number];
    });
  }

  // Whether the fill layer is painted at a point on screen.
  async function filledAt(page: Page, x: number, y: number): Promise<boolean> {
    const stage = (await page.locator('.stage').boundingBox())!;
    const box = (await page.locator('.page').boundingBox())!;
    return page.locator('canvas.fill').evaluate(
      (c: HTMLCanvasElement, p) => {
        const dx = Math.floor(((p.x - p.left) * c.width) / p.w);
        const dy = Math.floor(((p.y - p.top) * c.height) / p.h);
        return c.getContext('2d')!.getImageData(dx, dy, 1, 1).data[3] === 255;
      },
      { x: x + stage.x, y: y + stage.y, left: box.x, top: box.y, w: box.width, h: box.height },
    );
  }

  const inkPaths = (page: Page) => page.locator('svg.ink path:not(.draft)');

  test('the Line tool is only on the blank page', async ({ page }) => {
    await open(page, 'tulips');
    await expect(page.getByRole('button', { name: 'Line' })).toHaveCount(0);
    // Via the guide, as people get there.
    await page.goto('');
    await open(page, 'blank');
    await expect(page.getByRole('button', { name: 'Line' })).toBeVisible();
  });

  test('a wobbly loop becomes a smooth closed line that holds a fill', async ({ page }) => {
    await open(page, 'blank');
    await page.getByRole('button', { name: 'Line' }).click();
    const [cx, cy] = await pageCentre(page);
    // Drawn with a 12 px gap: the line closes it.
    await drawPath(page, circle(cx, cy, 90, 12));
    await expect(inkPaths(page)).toHaveCount(1);
    await expect(inkPaths(page)).toHaveAttribute('d', /^M.* C.* Z$/);
    // Nothing is painted: the line is a vector, not colour.
    expect(await paintedPixels(page)).toBe(0);

    await page.getByRole('button', { name: 'Fill' }).click();
    await tap(page, 'pen', cx, cy);
    await expect.poll(() => filledAt(page, cx, cy)).toBe(true);
    expect(await filledAt(page, cx + 130, cy)).toBe(false);
    expect(await filledAt(page, cx + 100, cy + 100)).toBe(false);

    // Undo takes the fill off, then the line; with no line, a fill covers
    // the whole page.
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(inkPaths(page)).toHaveCount(0);
    await tap(page, 'pen', cx, cy);
    await expect.poll(() => filledAt(page, cx + 130, cy)).toBe(true);
    // Redo isn't possible after a new step; undo the fill and redo the line.
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('button', { name: 'Redo' })).toBeEnabled();
  });

  test('a loose end that stops short of a line is joined onto it', async ({ page }) => {
    await open(page, 'blank');
    await page.getByRole('button', { name: 'Line' }).click();
    const [cx, cy] = await pageCentre(page);
    // A floor, then an arch whose feet stop 10 px above it.
    await drawPath(page, [
      [cx - 200, cy + 60],
      [cx + 200, cy + 60],
    ]);
    await drawPath(page, [
      [cx - 80, cy + 50],
      [cx - 80, cy - 40],
      [cx, cy - 80],
      [cx + 80, cy - 40],
      [cx + 80, cy + 50],
    ]);
    await expect(inkPaths(page)).toHaveCount(2);

    await page.getByRole('button', { name: 'Fill' }).click();
    await tap(page, 'pen', cx, cy);
    await expect.poll(() => filledAt(page, cx, cy)).toBe(true);
    // Outside the arch, above the floor: no leak.
    expect(await filledAt(page, cx - 150, cy + 30)).toBe(false);
    expect(await filledAt(page, cx, cy + 100)).toBe(false);
  });

  test('the lines are in the finished picture', async ({ page }) => {
    await open(page, 'blank');
    await page.getByRole('button', { name: 'Line' }).click();
    const [cx, cy] = await pageCentre(page);
    await drawPath(page, [
      [cx - 150, cy],
      [cx + 150, cy],
    ]);
    await page.getByRole('button', { name: 'Finished' }).click();
    const img = page.getByRole('img', { name: /Your coloured Blank page/ });
    await expect(img).toBeVisible({ timeout: 15_000 });
    // The middle of the exported page is ink-dark.
    const dark = await img.evaluate(async (el: HTMLImageElement) => {
      await el.decode();
      const c = document.createElement('canvas');
      c.width = el.naturalWidth;
      c.height = el.naturalHeight;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(el, 0, 0);
      const [r, g, b] = ctx.getImageData(c.width / 2, c.height / 2, 1, 1).data;
      return r + g + b < 250;
    });
    expect(dark).toBe(true);
  });
});

test.describe('paint by numbers', () => {
  const shown = (page: Page) => page.locator('svg.numbers .spot:not(.small):not(.covered)');

  test('is offered only on pictures that have numbers', async ({ page }) => {
    await open(page, 'blank');
    await expect(page.getByRole('button', { name: 'Paint by numbers' })).toHaveCount(0);
    await page.goto('');
    await open(page, 'butterfly');
    await expect(page.getByRole('button', { name: 'Paint by numbers' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('shows numbers and the picture’s palette, and colouring over a number removes it', async ({ page }) => {
    await open(page, 'butterfly');
    const toggle = page.getByRole('button', { name: 'Paint by numbers' });
    await expect(page.locator('svg.numbers')).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(await shown(page).count()).toBeGreaterThan(10);

    // The tin holds the picture's six colours, numbered.
    const tin = page.getByRole('group', { name: 'Colours' });
    await expect(tin.locator('.pan')).toHaveCount(6);
    await tin.getByRole('button', { name: '4, marigold' }).click();
    await expect(page.getByRole('img', { name: 'Current colour: 4 · marigold' })).toBeVisible();
    const fours = page.locator('svg.numbers .spot.on:not(.small):not(.covered)');
    const count = await fours.count();
    expect(count).toBeGreaterThan(1);

    // Fill the area under a 4: its number goes; undo brings it back.
    const stage = (await page.locator('.stage').boundingBox())!;
    const box = (await fours.first().locator('text').boundingBox())!;
    await page.getByRole('button', { name: 'Fill' }).click();
    await tap(page, 'pen', box.x - stage.x + box.width / 2, box.y - stage.y + box.height / 2);
    await expect(fours).toHaveCount(count - 1);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(fours).toHaveCount(count);

    // Off: no numbers, and the usual tin.
    await toggle.click();
    await expect(page.locator('svg.numbers')).toHaveCount(0);
    await expect(tin.locator('.pan')).toHaveCount(16);
    await expect(tin.locator('.badge')).toHaveCount(0);
  });

  test('small areas get their numbers once zoomed in far enough', async ({ page }) => {
    await open(page, 'butterfly');
    await page.getByRole('button', { name: 'Paint by numbers' }).click();
    await expect.poll(() => shown(page).count()).toBeGreaterThan(10);
    const atFit = await shown(page).count();
    expect(await page.locator('svg.numbers .spot.small').count()).toBeGreaterThan(0);
    const fontAtFit = await page.locator('svg.numbers').evaluate((el) => getComputedStyle(el).getPropertyValue('--fs'));

    const [cx, cy] = await pageCentre(page);
    for (let i = 0; i < 12; i++) {
      await page.locator('.stage').dispatchEvent('wheel', { deltaY: -300, clientX: cx, clientY: cy });
    }
    await expect.poll(() => page.locator('svg.numbers .spot.small').count()).toBeLessThan(atFit);
    // Numbers keep one size on screen: smaller in document terms.
    const fontZoomed = await page.locator('svg.numbers').evaluate((el) => getComputedStyle(el).getPropertyValue('--fs'));
    expect(Number(fontZoomed)).toBeLessThan(Number(fontAtFit));
  });
});
