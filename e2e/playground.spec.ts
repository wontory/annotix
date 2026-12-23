import { expect, type Page, test } from '@playwright/test';

const stat = async (page: Page, label: string) => {
  const row = page.locator('.stats tr', { hasText: label });
  return (await row.locator('td').nth(1).innerText()).trim();
};

const stage = (page: Page) => page.locator('.stage');

/** Opens an inspector tab (the panels of the others stay mounted, just hidden). */
const openTab = (page: Page, name: string) => page.getByRole('tab', { name }).click();

async function waitReady(page: Page) {
  // The stats live in a background tab: mounted, so they are read without opening it.
  await expect(page.locator('.stats')).toBeAttached({ timeout: 30_000 });
  await expect.poll(() => stat(page, '재구성 대기'), { timeout: 30_000 }).toBe('0');
}

test.describe('gigapixel (OpenSeadragon)', () => {
  test('renders annotations, survives zoom, and tools work', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.goto('/?src=gigapixel');
    await waitReady(page);
    expect(await stat(page, '레이블')).toBe('10,010');
    // Fully zoomed out nothing is big enough for a tag: no decorations are created at all.
    expect(await stat(page, '데코레이션')).toBe('0');
    await page.screenshot({ path: 'e2e/out/giga-overview.png' });

    const box = (await stage(page).boundingBox()) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, -400);
      await page.waitForTimeout(80);
    }
    await page.waitForTimeout(1200);
    await waitReady(page);
    await page.screenshot({ path: 'e2e/out/giga-zoomed.png' });
    const decorated = Number(await stat(page, '데코레이션'));
    expect(decorated).toBeGreaterThan(0);
    expect(decorated).toBeLessThanOrEqual(400);

    // Draw a box.
    await page.keyboard.press('b');
    await page.mouse.move(cx - 100, cy - 60);
    await page.mouse.down();
    await page.mouse.move(cx, cy, { steps: 5 });
    await page.mouse.move(cx + 100, cy + 60, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => stat(page, '레이블')).toBe('10,011');

    // Paint a mask stroke.
    await page.keyboard.press('2');
    await page.keyboard.press('m');
    await page.mouse.move(cx - 200, cy + 150);
    await page.mouse.down();
    await page.mouse.move(cx + 200, cy + 180, { steps: 20 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect(Number(await stat(page, '마스크 타일'))).toBeGreaterThan(0);
    // The stroke became a mask object.
    await expect.poll(() => stat(page, '레이블')).toBe('10,012');
    // Shift+stroke adds to that mask: no new object.
    await page.keyboard.down('Shift');
    await page.mouse.move(cx - 200, cy + 200);
    await page.mouse.down();
    await page.mouse.move(cx - 100, cy + 220, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await page.waitForTimeout(100);
    expect(await stat(page, '레이블')).toBe('10,012');
    // A plain stroke after releasing is a new object.
    await page.mouse.move(cx + 260, cy + 240);
    await page.mouse.down();
    await page.mouse.move(cx + 300, cy + 260, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => stat(page, '레이블')).toBe('10,013');
    await page.screenshot({ path: 'e2e/out/giga-drawn.png' });

    // It can be selected like any shape: find a spot on the stroke where it is the top hit, click it.
    await page.keyboard.press('Escape');
    await page.keyboard.press('v');
    type Engine = {
      screenToImage(p: [number, number]): [number, number];
      hitTest(p: [number, number]): { id: string; shape: { type: string } }[];
      getIdsWithState(f: string): string[];
      get(id: string): { shape: { type: string } } | undefined;
    };
    const spot = await page.evaluate(
      ({ x0, y0, x1, y1, ox, oy }) => {
        const e = (window as unknown as { __annotix: Engine }).__annotix;
        for (let t = 0.05; t < 1; t += 0.05) {
          const sx = x0 + (x1 - x0) * t - ox;
          const sy = y0 + (y1 - y0) * t - oy;
          if (e.hitTest(e.screenToImage([sx, sy]))[0]?.shape.type === 'mask')
            return [sx + ox, sy + oy];
        }
        return null;
      },
      { x0: cx - 200, y0: cy + 150, x1: cx + 200, y1: cy + 180, ox: box.x, oy: box.y },
    );
    expect(spot).not.toBeNull();
    await page.mouse.click((spot as number[])[0] as number, (spot as number[])[1] as number);
    const selectedType = await page.evaluate(() => {
      const e = (window as unknown as { __annotix: Engine }).__annotix;
      return e.getIdsWithState('selected').map((id) => e.get(id)?.shape.type);
    });
    expect(selectedType).toEqual(['mask']);
    await page.screenshot({ path: 'e2e/out/giga-mask-selected.png' });

    // Undo the second mask, the Shift stroke, the first mask, then the box.
    for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z');
    await expect.poll(() => stat(page, '레이블')).toBe('10,010');

    // Click the centre of a visible bbox that nothing smaller overlaps; the card appears and deletes it.
    await page.keyboard.press('v');
    const target = await page.evaluate(() => {
      type R = { x: number; y: number; width: number; height: number };
      const e = (
        window as unknown as {
          __annotix: {
            getVisibleBounds(): R;
            query(r: R): { id: string; shape: { type: string } }[];
            getBounds(id: string): R;
            hitTest(p: [number, number]): { id: string }[];
            imageToScreen(p: [number, number]): [number, number];
          };
        }
      ).__annotix;
      for (const a of e.query(e.getVisibleBounds())) {
        if (a.shape.type !== 'bbox') continue;
        const b = e.getBounds(a.id);
        const c: [number, number] = [b.x + b.width / 2, b.y + b.height / 2];
        if (e.hitTest(c)[0]?.id === a.id) return e.imageToScreen(c);
      }
      return null;
    });
    expect(target).not.toBeNull();
    const [tx, ty] = target as [number, number];
    await page.mouse.click(box.x + tx, box.y + ty);
    await expect(page.locator('.card:visible')).toHaveCount(1);
    await page.screenshot({ path: 'e2e/out/giga-card.png' });
    await page.locator('.card:visible').getByRole('button', { name: '삭제' }).click();
    await expect.poll(() => stat(page, '레이블')).toBe('10,009');
    await expect(page.locator('.card:visible')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('100k annotations load and render', async ({ page }) => {
    await page.goto('/?src=gigapixel');
    await waitReady(page);
    await openTab(page, '데이터');
    await page.getByRole('button', { name: '100,000개' }).click();
    await expect.poll(() => stat(page, '레이블'), { timeout: 30_000 }).toBe('100,010');
    await waitReady(page);
    const loadText = await page.locator('.hint', { hasText: '불러오기' }).innerText();
    console.log(`100k ${loadText}, frame ${await stat(page, '프레임 처리')}`);
    await page.screenshot({ path: 'e2e/out/giga-100k.png' });
  });
});

test('plain image (PixiJS viewport)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  await page.getByRole('combobox', { name: '이미지' }).selectOption('photo');
  await waitReady(page);
  expect(await stat(page, '레이블')).toBe('1,010');
  const box = (await stage(page).boundingBox()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -600);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'e2e/out/photo.png' });
  expect(errors).toEqual([]);
});

test('overlay stays aligned with OpenSeadragon when rotated and flipped', async ({ page }) => {
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  await openTab(page, '표시');
  await page.getByRole('button', { name: '90° 회전' }).click();
  await page.getByRole('button', { name: '좌우 반전' }).click();
  await page.waitForTimeout(1500);
  const result = await page.evaluate(() => {
    type Pt = { x: number; y: number };
    const w = window as unknown as {
      __annotix: {
        imageToScreen(p: [number, number]): [number, number];
        getTransform(): { flipped?: boolean };
      };
      __viewer: {
        world: { getItemAt(i: number): { imageToViewerElementCoordinates(p: unknown): Pt } };
        viewport: { getFlip(): boolean };
        canvas: HTMLElement;
      };
      __OpenSeadragon: { Point: new (x: number, y: number) => unknown };
    };
    const item = w.__viewer.world.getItemAt(0);
    const P = w.__OpenSeadragon.Point;
    const width = w.__viewer.canvas.clientWidth;
    let max = 0;
    const points: [number, number][] = [
      [0, 0],
      [100_000, 100_000],
      [12_345, 187_654],
      [199_999, 3],
      [77_777, 55_555],
    ];
    for (const [x, y] of points) {
      const a = w.__annotix.imageToScreen([x, y]);
      // OSD's helper is flip-unaware; its drawer mirrors around the canvas width.
      const b = item.imageToViewerElementCoordinates(new P(x, y));
      const bx = w.__viewer.viewport.getFlip() ? width - b.x : b.x;
      max = Math.max(max, Math.hypot(a[0] - bx, a[1] - b.y));
    }
    return { max, flipped: !!w.__annotix.getTransform().flipped };
  });
  expect(result.flipped).toBe(true);
  expect(result.max).toBeLessThan(0.01);
  const box = (await stage(page).boundingBox()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 14; i++) {
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(1500);
  await waitReady(page);
  await page.screenshot({ path: 'e2e/out/giga-rotated-flipped.png' });
});

test('large mask fills are compressed once idle', async ({ page }) => {
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  // Paint a 40 000 × 40 000 px region (~6 000 tiles, ~1.6 GB if stored raw).
  const t0 = await page.evaluate(() => {
    const e = (
      window as unknown as {
        __annotix: { getMask(id: string): { paintPolygon(r: number[][]): void } };
      }
    ).__annotix;
    const start = performance.now();
    e.getMask('mask-tumor-0')?.paintPolygon([
      [50_000, 50_000, 90_000, 50_000, 90_000, 90_000, 50_000, 90_000],
    ]);
    return performance.now() - start;
  });
  console.log(`40k² fill: ${t0.toFixed(0)} ms`);
  await page.waitForTimeout(4500);
  const mem = await page.evaluate(() =>
    (
      window as unknown as {
        __annotix: { getMask(id: string): { memory(): Record<string, number> } };
      }
    ).__annotix
      .getMask('mask-tumor-0')
      ?.memory(),
  );
  console.log(JSON.stringify(mem));
  expect(mem?.rawBytes ?? 1).toBeLessThan(70 * 1024 * 1024);
  expect(mem?.compressedBytes ?? 1e9).toBeLessThan(5 * 1024 * 1024);
});

test('transform handles resize, move, and undo (@annotix/edit)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  const box = (await stage(page).boundingBox()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(1200);
  await waitReady(page);
  await page.keyboard.press('v');

  type R = { x: number; y: number; width: number; height: number };
  type BBox = {
    type: 'bbox';
    x: number;
    y: number;
    width: number;
    height: number;
    rotation?: number;
  };
  type E = {
    getVisibleBounds(): R;
    query(r: R): { id: string; shape: BBox }[];
    get(id: string): { shape: BBox } | undefined;
    hitTest(p: [number, number]): { id: string }[];
    imageToScreen(p: [number, number]): [number, number];
    pixelSize: number;
  };
  // A plain, unobstructed box that is big on screen and fully visible.
  const pick = await page.evaluate(
    ({ w, h }) => {
      const e = (window as unknown as { __annotix: E }).__annotix;
      for (const a of e.query(e.getVisibleBounds())) {
        const s = a.shape;
        if (s.type !== 'bbox' || s.rotation) continue;
        const c: [number, number] = [s.x + s.width / 2, s.y + s.height / 2];
        const tl = e.imageToScreen([s.x, s.y]);
        const br = e.imageToScreen([s.x + s.width, s.y + s.height]);
        if (br[0] - tl[0] < 60 || tl[0] < 40 || tl[1] < 60 || br[0] > w - 300 || br[1] > h - 300)
          continue;
        if (e.hitTest(c)[0]?.id !== a.id) continue;
        return { id: a.id, shape: s, center: e.imageToScreen(c), br, pixel: e.pixelSize };
      }
      return null;
    },
    { w: box.width, h: box.height },
  );
  expect(pick).not.toBeNull();
  const p = pick as NonNullable<typeof pick>;
  const shapeOf = () =>
    page.evaluate((id) => (window as unknown as { __annotix: E }).__annotix.get(id)?.shape, p.id);

  // Select, then drag the bottom-right handle by (+40, +30) screen px.
  await page.mouse.click(box.x + p.center[0], box.y + p.center[1]);
  await page.mouse.move(box.x + p.br[0], box.y + p.br[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + p.br[0] + 40, box.y + p.br[1] + 30, { steps: 6 });
  await page.mouse.up();
  const resized = (await shapeOf()) as BBox;
  expect(resized.x).toBeCloseTo(p.shape.x, 3);
  expect(resized.width).toBeCloseTo(p.shape.width + 40 * p.pixel, 0);
  expect(resized.height).toBeCloseTo(p.shape.height + 30 * p.pixel, 0);
  await page.screenshot({ path: 'e2e/out/edit-resized.png' });

  // Drag the body.
  await page.mouse.move(box.x + p.center[0], box.y + p.center[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + p.center[0] - 50, box.y + p.center[1], { steps: 6 });
  await page.mouse.up();
  const moved = (await shapeOf()) as BBox;
  expect(moved.x).toBeCloseTo(resized.x - 50 * p.pixel, 0);
  expect(moved.width).toBeCloseTo(resized.width, 3);

  // Undo both edits.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  const back = (await shapeOf()) as BBox;
  expect(back.x).toBeCloseTo(p.shape.x, 3);
  expect(back.width).toBeCloseTo(p.shape.width, 3);
  expect(errors).toEqual([]);
});

test('z-order: bring to front wins the hit test and survives undo', async ({ page }) => {
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  type E = {
    add(a: unknown): void;
    hitTest(p: [number, number]): { id: string }[];
    bringToFront(ids: string[]): unknown[];
    get(id: string): { zIndex?: number } | undefined;
  };
  const r = await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    // A small box on top of a big one: the small one wins by area until the big one is raised.
    e.add({
      id: 'z-big',
      classId: 'cell',
      shape: { type: 'bbox', x: 1000, y: 1000, width: 400, height: 400 },
    });
    e.add({
      id: 'z-small',
      classId: 'tumor',
      shape: { type: 'bbox', x: 1100, y: 1100, width: 50, height: 50 },
    });
    const before = e.hitTest([1120, 1120])[0]?.id;
    e.bringToFront(['z-big']);
    const after = e.hitTest([1120, 1120])[0]?.id;
    return { before, after, z: e.get('z-big')?.zIndex };
  });
  expect(r.before).toBe('z-small');
  expect(r.after).toBe('z-big');
  expect(r.z).toBeGreaterThan(0);
});

test('shape booleans merge a selection and undo as one step; ruler measures', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  type E = {
    add(a: unknown): void;
    get(id: string): unknown;
    getIdsWithState(f: string): string[];
    setExclusiveState(f: string, ids: string[]): void;
    fitBounds(r: unknown, o: unknown): void;
  };
  await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    e.add([
      {
        id: 'u-box',
        classId: 'cell',
        shape: { type: 'bbox', x: 5000, y: 5000, width: 600, height: 400 },
      },
      {
        id: 'u-ell',
        classId: 'tumor',
        shape: { type: 'ellipse', cx: 5600, cy: 5400, rx: 250, ry: 180 },
      },
    ]);
    e.fitBounds({ x: 4800, y: 4800, width: 1300, height: 1000 }, { immediately: true });
    e.setExclusiveState('selected', ['u-box', 'u-ell']);
  });
  await page.getByRole('button', { name: '합치기' }).click();
  const merged = await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    const ids = e.getIdsWithState('selected');
    return { ids, a: e.get(ids[0] as string), box: e.get('u-box') ?? null } as {
      ids: string[];
      a: { classId: string; shape: { type: string } };
      box: unknown;
    };
  });
  expect(merged.ids).toHaveLength(1);
  expect(merged.a.shape.type).toBe('polygon');
  expect(merged.a.classId).toBe('cell'); // the larger shape's class
  expect(merged.box).toBeNull();
  await page.keyboard.press('Control+z');
  const undone = await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    return [!!e.get('u-box'), !!e.get('u-ell')];
  });
  expect(undone).toEqual([true, true]);

  await page.keyboard.press('r');
  const bb = (await page.locator('.stage').boundingBox()) as { x: number; y: number };
  await page.mouse.move(bb.x + 300, bb.y + 300);
  await page.mouse.down();
  await page.mouse.move(bb.x + 600, bb.y + 700, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('.measure-label')).toContainText('px');
  await page.keyboard.press('Escape');
  await expect(page.locator('.measure-label')).toBeHidden();
  expect(errors).toEqual([]);
});

test('mask objects drag-move with the select tool and undo', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  type E = {
    getAll(): { shape: { type: string } }[];
    setAnnotations(l: unknown[]): void;
    focus(id: string, o: unknown): void;
    getBounds(id: string): { x: number; y: number; width: number; height: number };
    imageToScreen(p: [number, number]): [number, number];
    hitTest(p: [number, number]): { id: string }[];
    pixelSize: number;
    viewport: { mountElement: HTMLElement };
  };
  await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    e.setAnnotations(e.getAll().filter((a) => a.shape.type === 'mask'));
    e.focus('mask-tumor-3', { immediately: true });
  });
  await waitReady(page);
  const start = await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    const b = e.getBounds('mask-tumor-3');
    const c: [number, number] = [b.x + b.width / 2, b.y + b.height / 2];
    const s = e.imageToScreen(c);
    const r = e.viewport.mountElement.getBoundingClientRect();
    return { b, hit: e.hitTest(c)[0]?.id, x: s[0] + r.left, y: s[1] + r.top, px: e.pixelSize };
  });
  expect(start.hit).toBe('mask-tumor-3');
  await page.keyboard.press('v');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 60, start.y + 30, { steps: 6 });
  await page.mouse.up();
  const moved = await page.evaluate(() =>
    (window as unknown as { __annotix: E }).__annotix.getBounds('mask-tumor-3'),
  );
  expect(moved.x - start.b.x).toBeCloseTo(60 * start.px, -1);
  expect(moved.y - start.b.y).toBeCloseTo(30 * start.px, -1);
  expect(moved.width).toBe(start.b.width);
  await page.keyboard.press('Control+z');
  const back = await page.evaluate(() =>
    (window as unknown as { __annotix: E }).__annotix.getBounds('mask-tumor-3'),
  );
  expect(back).toEqual(start.b);
  expect(errors).toEqual([]);
});

test('snapshot captures image and labels into one canvas', async ({ page }) => {
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  type E = { snapshot(o?: unknown): HTMLCanvasElement };
  const r = await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    // Count opaque pixels on a sparse grid to tell "image", "labels only" and "nothing" apart.
    const opaque = (c: HTMLCanvasElement) => {
      const d = (c.getContext('2d') as CanvasRenderingContext2D).getImageData(
        0,
        0,
        c.width,
        c.height,
      ).data;
      let n = 0;
      let samples = 0;
      for (let i = 3; i < d.length; i += 4 * 97) {
        samples++;
        if ((d[i] as number) > 0) n++;
      }
      return n / samples;
    };
    const all = e.snapshot();
    return {
      w: all.width,
      h: all.height,
      all: opaque(all),
      labels: opaque(e.snapshot({ image: false })),
      image: opaque(e.snapshot({ annotations: false })),
    };
  });
  expect(r.w).toBeGreaterThan(100);
  expect(r.all).toBeGreaterThan(0.5); // the image covers most of the view
  expect(r.image).toBeGreaterThan(0.5);
  expect(r.labels).toBeGreaterThan(0); // some labels
  expect(r.labels).toBeLessThan(r.all);
});

test('a mask object converts to its rotated box and back; the minimap shows labels', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  type E = {
    get(id: string): { shape: { type: string; rotation?: number; width?: number } } | undefined;
    setExclusiveState(f: string, ids: string[]): void;
    focus(id: string, o: unknown): void;
  };
  await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    e.setExclusiveState('selected', ['mask-tumor-3']);
    e.focus('mask-tumor-3', { immediately: true });
  });
  await page.getByRole('button', { name: '박스로' }).click();
  const r = await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    return { mask: !!e.get('mask-tumor-3'), box: e.get('mask-tumor-3-box')?.shape };
  });
  expect(r.mask).toBe(false);
  expect(r.box?.type).toBe('bbox');
  expect(r.box?.width).toBeGreaterThan(100);
  await page.keyboard.press('Control+z');
  const back = await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    return [!!e.get('mask-tumor-3'), !!e.get('mask-tumor-3-box')];
  });
  expect(back).toEqual([true, false]);

  // Minimap: the thumbnail and the label dots are painted.
  await page.waitForTimeout(500);
  const painted = await page.evaluate(() => {
    const c = document.querySelector('.minimap canvas') as HTMLCanvasElement;
    const d = (c.getContext('2d') as CanvasRenderingContext2D).getImageData(
      0,
      0,
      c.width,
      c.height,
    ).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if ((d[i] as number) > 0) n++;
    return n;
  });
  expect(painted).toBeGreaterThan(100);
  expect(errors).toEqual([]);
});

test('a mask traces into polygons and back; Tab walks labels on screen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  type A = { id: string; shape: { type: string; rings?: number[][] } };
  type E = {
    get(id: string): A | undefined;
    getAll(): A[];
    setExclusiveState(f: string, ids: string[]): void;
    getIdsWithState(f: string): string[];
    focus(id: string, o: unknown): void;
    getVisibleBounds(): { x: number; y: number; width: number; height: number };
    getBounds(id: string): { x: number; y: number; width: number; height: number } | undefined;
  };
  await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    e.setExclusiveState('selected', ['mask-tumor-3']);
    e.focus('mask-tumor-3', { immediately: true });
  });
  await page.getByRole('button', { name: '폴리곤으로' }).click();
  const r = await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    const made = e.getIdsWithState('selected').map((id) => e.get(id));
    return {
      mask: !!e.get('mask-tumor-3'),
      types: [...new Set(made.map((a) => a?.shape.type))],
      points: made.reduce((n, a) => n + (a?.shape.rings?.[0]?.length ?? 0) / 2, 0),
    };
  });
  expect(r.mask).toBe(false);
  expect(r.types).toEqual(['polygon']);
  // Simplified: a blob outline, not thousands of pixel steps.
  expect(r.points).toBeGreaterThan(8);
  expect(r.points).toBeLessThan(2000);
  await page.keyboard.press('Control+z');
  expect(
    await page.evaluate(
      () => !!(window as unknown as { __annotix: E }).__annotix.get('mask-tumor-3'),
    ),
  ).toBe(true);

  // Tab: next label in reading order, always on screen.
  await stage(page)
    .click({ position: { x: 5, y: 5 } })
    .catch(() => {});
  await page.keyboard.press('Escape');
  const seen: string[] = [];
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab');
    const s = await page.evaluate(() => {
      const e = (window as unknown as { __annotix: E }).__annotix;
      const [id] = e.getIdsWithState('selected');
      return id ? { id, y: e.getBounds(id)?.y ?? 0 } : null;
    });
    expect(s).not.toBeNull();
    seen.push(s?.id as string);
  }
  expect(new Set(seen).size).toBe(4);
  await page.keyboard.press('Shift+Tab');
  const back = await page.evaluate(
    () => (window as unknown as { __annotix: E }).__annotix.getIdsWithState('selected')[0],
  );
  expect(back).toBe(seen[2]);
  expect(errors).toEqual([]);
});

test('labels outside the image: warned, clipped, undone; edits stay inside', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  type S = { type: string; x?: number; y?: number; width?: number; rings?: number[][] };
  type E = {
    setAnnotations(l: unknown[]): void;
    get(id: string): { shape: S } | undefined;
    count: number;
    fitBounds(r: unknown, o: unknown): void;
    imageToScreen(p: [number, number]): [number, number];
    setExclusiveState(f: string, ids: string[]): void;
  };
  await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    e.setAnnotations([
      {
        id: 'in',
        classId: 'cell',
        shape: { type: 'bbox', x: 400, y: 400, width: 300, height: 200 },
      },
      {
        id: 'half',
        classId: 'cell',
        shape: { type: 'bbox', x: -200, y: 1200, width: 400, height: 300 },
      },
      {
        id: 'ell',
        classId: 'tumor',
        shape: { type: 'ellipse', cx: 0, cy: 2000, rx: 300, ry: 200 },
      },
      {
        id: 'gone',
        classId: 'cell',
        shape: { type: 'bbox', x: -900, y: 100, width: 100, height: 100 },
      },
    ]);
    e.fitBounds({ x: -1000, y: 0, width: 3000, height: 2500 }, { immediately: true });
  });
  const notice = page.getByRole('status').filter({ hasText: '이미지 밖' });
  await expect(notice).toContainText('3개');
  await notice.getByRole('button', { name: '모두 자르기' }).click();
  await expect(notice).toHaveCount(0);
  const clipped = await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    return { half: e.get('half')?.shape, ell: e.get('ell')?.shape.type, gone: !!e.get('gone') };
  });
  expect(clipped.half).toMatchObject({ x: 0, width: 200 });
  expect(clipped.ell).toBe('polygon');
  expect(clipped.gone).toBe(false);
  await page.keyboard.press('Control+z');
  await expect(notice).toContainText('3개');

  // Dragging a box past the left edge stops it at x = 0.
  await page.keyboard.press('v');
  const [sx, sy] = await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    e.setExclusiveState('selected', ['in']);
    return e.imageToScreen([550, 500]);
  });
  const st = (await stage(page).boundingBox()) as { x: number; y: number };
  await page.mouse.move(st.x + sx, st.y + sy);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(st.x + sx - i * 40, st.y + sy);
  await page.mouse.up();
  const moved = await page.evaluate(
    () => (window as unknown as { __annotix: E }).__annotix.get('in')?.shape,
  );
  expect(moved?.x).toBe(0);
  expect(moved?.width).toBe(300);
  expect(errors).toEqual([]);
});

test('label list: search, sort, click to select; rows stay virtual', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  // Select tool: its Delete/Backspace must not fire while typing in the search box.
  await page.keyboard.press('v');
  const list = page.locator('.label-list');
  await list.getByLabel('범위').selectOption('all');
  await expect(list.locator('.count')).not.toHaveText('0개');
  // Only a window of rows is in the DOM, however many labels there are.
  expect(await list.locator('.rows button').count()).toBeLessThan(30);
  await list.getByLabel('레이블 검색').fill('혈관');
  await list.getByLabel('정렬').selectOption('size');
  const first = list.locator('.rows button').first();
  await expect(first).toContainText('혈관');
  await first.click();
  const sel = await page.evaluate(() => {
    const e = (
      window as unknown as {
        __annotix: { getIdsWithState(f: string): string[]; get(id: string): { classId?: string } };
      }
    ).__annotix;
    const ids = e.getIdsWithState('selected');
    return ids.map((id) => e.get(id)?.classId);
  });
  expect(sel).toEqual(['vessel']);
  await expect(first).toHaveAttribute('aria-pressed', 'true');

  // Backspace in the search box edits the text; the selected label stays.
  const search = list.getByLabel('레이블 검색');
  await search.click();
  await search.press('End');
  await search.press('Backspace');
  await expect(search).toHaveValue('혈');
  const still = await page.evaluate(() => {
    const e = (window as unknown as { __annotix: { getIdsWithState(f: string): string[] } })
      .__annotix;
    return e.getIdsWithState('selected').length;
  });
  expect(still).toBe(1);
  expect(errors).toEqual([]);
});

test('magic wand: click makes a polygon, Shift adds, Alt cuts, undo restores', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?src=photo');
  await waitReady(page);
  await page.keyboard.press('w');
  type E = {
    getIdsWithState(f: string): string[];
    get(id: string): { shape: { type: string; rings: number[][] } } | undefined;
    count: number;
  };
  const info = () =>
    page.evaluate(() => {
      const e = (window as unknown as { __annotix: E }).__annotix;
      const ids = e.getIdsWithState('selected');
      const a = ids[0] ? e.get(ids[0]) : undefined;
      let area = 0;
      for (const r of ids.flatMap((id) => e.get(id)?.shape.rings ?? [])) {
        let s = 0;
        for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
          s += (r[j] as number) * (r[i + 1] as number) - (r[i] as number) * (r[j + 1] as number);
        area += s / 2;
      }
      return { n: ids.length, type: a?.shape.type, area: Math.abs(area), count: e.count };
    });
  const st = (await stage(page).boundingBox()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  const before = (await info()).count;
  // The region is computed in a worker: wait for each click to land.
  await page.mouse.click(st.x + st.width * 0.5, st.y + st.height * 0.25);
  await expect.poll(async () => (await info()).count).toBe(before + 1);
  const one = await info();
  expect(one).toMatchObject({ n: 1, type: 'polygon', count: before + 1 });
  expect(one.area).toBeGreaterThan(1000);
  // Shift+click elsewhere adds to the selection's region (a separate blob becomes its own polygon).
  await page.keyboard.down('Shift');
  await page.mouse.click(st.x + st.width * 0.97, st.y + st.height * 0.6);
  await page.keyboard.up('Shift');
  await expect.poll(async () => (await info()).area).toBeGreaterThan(one.area);
  const grown = await info();
  expect(grown.count).toBeLessThanOrEqual(one.count + 1);
  expect(grown.area).toBeGreaterThan(one.area);
  // Alt+click on the first region cuts it away again.
  await page.keyboard.down('Alt');
  await page.mouse.click(st.x + st.width * 0.5, st.y + st.height * 0.25);
  await page.keyboard.up('Alt');
  await expect.poll(async () => (await info()).area).toBeLessThan(grown.area);
  const cut = await info();
  expect(cut.area).toBeLessThan(grown.area);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  expect((await info()).count).toBe(before);
  expect(errors).toEqual([]);
});

test('locked labels: selectable, but no drag, delete or relabel; L toggles', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  type S = { type: string; x: number; y: number };
  type E = {
    setAnnotations(l: unknown[]): void;
    get(id: string): { classId?: string; shape: S } | undefined;
    getState(id: string): { locked?: boolean };
    fitBounds(r: unknown, o: unknown): void;
    imageToScreen(p: [number, number]): [number, number];
    setExclusiveState(f: string, ids: string[]): void;
  };
  await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    e.setAnnotations([
      {
        id: 'k',
        classId: 'cell',
        shape: { type: 'bbox', x: 1000, y: 1000, width: 400, height: 300 },
      },
    ]);
    e.fitBounds({ x: 0, y: 0, width: 3000, height: 2500 }, { immediately: true });
  });
  await page.keyboard.press('v');
  const st = (await stage(page).boundingBox()) as { x: number; y: number };
  const [sx, sy] = await page.evaluate(() =>
    (window as unknown as { __annotix: E }).__annotix.imageToScreen([1200, 1150]),
  );
  await page.mouse.click(st.x + sx, st.y + sy);
  await page.keyboard.press('l');
  const get = () =>
    page.evaluate(() => {
      const e = (window as unknown as { __annotix: E }).__annotix;
      const a = e.get('k');
      return { x: a?.shape.x, cls: a?.classId, exists: !!a, locked: !!e.getState('k').locked };
    });
  expect(await get()).toMatchObject({ locked: true, x: 1000 });
  // Drag, relabel and delete are all refused.
  await page.mouse.move(st.x + sx, st.y + sy);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(st.x + sx + i * 30, st.y + sy);
  await page.mouse.up();
  await page.keyboard.press('2');
  await page.keyboard.press('Delete');
  expect(await get()).toMatchObject({ exists: true, x: 1000, cls: 'cell', locked: true });
  await expect(page.locator('.card')).toContainText('잠김');
  // Unlock: now it moves.
  await page.keyboard.press('l');
  await page.mouse.move(st.x + sx, st.y + sy);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(st.x + sx + i * 30, st.y + sy);
  await page.mouse.up();
  const after = await get();
  expect(after.locked).toBe(false);
  expect(after.x).toBeGreaterThan(1000);
  expect(errors).toEqual([]);
});

test('COCO export → import round trip keeps shapes and mask pixels', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  type E = {
    count: number;
    forEach(fn: (a: { id: string; shape: { type: string } }) => void): void;
    get(id: string): { shape: Record<string, unknown> } | undefined;
    getMask(id: string): { getBounds(): unknown } | undefined;
    clear(): void;
  };
  // A rotated box and an ellipse: not COCO types, they ride along in attributes.
  await page.evaluate(() =>
    (window as unknown as { __annotix: { add(a: unknown[]): void } }).__annotix.add([
      {
        id: 'rot',
        classId: 'cell',
        shape: { type: 'bbox', x: 500, y: 500, width: 300, height: 120, rotation: 0.3 },
      },
    ]),
  );
  await openTab(page, '데이터');
  const coco = page.locator('section', { hasText: '데이터 (COCO JSON)' });
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    coco.getByRole('button', { name: '내보내기' }).click(),
  ]);
  const path = await dl.path();
  const json = JSON.parse(await (await import('node:fs/promises')).readFile(path, 'utf8')) as {
    images: { width: number; height: number }[];
    annotations: {
      segmentation: unknown;
      area: number;
      iscrowd: number;
      attributes: { annotix_id: string };
    }[];
  };
  const before = await page.evaluate(() => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    const types: Record<string, number> = {};
    let rotId = '';
    e.forEach((a) => {
      types[a.shape.type] = (types[a.shape.type] ?? 0) + 1;
      if (!rotId && a.shape.type === 'bbox' && (a.shape as { rotation?: number }).rotation)
        rotId = a.id;
    });
    return {
      count: e.count,
      types,
      rotId,
      rot: e.get(rotId)?.shape,
      maskBounds: e.getMask('mask-tumor-3')?.getBounds(),
    };
  });
  expect(json.annotations).toHaveLength(before.count);
  // Every mask RLE covers the whole image exactly.
  const { width, height } = json.images[0] as { width: number; height: number };
  const rles = json.annotations.filter((a) => a.iscrowd === 1);
  expect(rles.length).toBeGreaterThan(0);
  for (const a of rles) {
    const counts = (a.segmentation as { counts: number[] }).counts;
    expect(counts.reduce((s, n) => s + n, 0)).toBe(width * height);
    expect(counts.filter((_, i) => i % 2 === 1).reduce((s, n) => s + n, 0)).toBe(a.area);
  }

  // Clear, import the same file, compare.
  await page.evaluate(() => (window as unknown as { __annotix: E }).__annotix.clear());
  await page.locator('input[type=file][aria-label="COCO 파일"]').setInputFiles(path);
  await expect(coco).toContainText('가져옴');
  const after = await page.evaluate((rotId) => {
    const e = (window as unknown as { __annotix: E }).__annotix;
    const types: Record<string, number> = {};
    e.forEach((a) => {
      types[a.shape.type] = (types[a.shape.type] ?? 0) + 1;
    });
    const m = e.get('mask-tumor-3')?.shape as { maskId?: string } | undefined;
    return {
      count: e.count,
      types,
      rot: e.get(rotId)?.shape,
      maskBounds: m?.maskId ? e.getMask(m.maskId)?.getBounds() : null,
    };
  }, before.rotId);
  expect(before.rotId).not.toBe('');
  expect(after.count).toBe(before.count);
  expect(after.types).toEqual(before.types);
  expect(after.rot).toEqual(before.rot);
  expect(after.maskBounds).toEqual(before.maskBounds);
  expect(errors).toEqual([]);
});

for (const src of ['photo', 'gigapixel'] as const) {
  test(`two-finger pinch zooms even while a tool owns the first finger (${src})`, async ({
    page,
  }) => {
    await page.goto(`/?src=${src}`);
    await waitReady(page);
    type E = { getTransform(): { scale: number } };
    const scale = () =>
      page.evaluate(() => (window as unknown as { __annotix: E }).__annotix.getTransform().scale);
    const labels = await stat(page, '레이블');
    const before = await scale();
    const box = (await stage(page).boundingBox()) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, pts: [number, number][]) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: pts.map(([x, y], id) => ({ x, y, id })),
      });
    // Box tool: the first finger starts a draft box.
    await page.keyboard.press('b');
    await touch('touchStart', [[cx - 40, cy]]);
    await touch('touchMove', [[cx - 50, cy + 10]]);
    // The second finger turns it into a pinch: spread from 80 px to 400 px apart.
    await touch('touchStart', [
      [cx - 50, cy + 10],
      [cx + 40, cy],
    ]);
    for (let i = 1; i <= 8; i++) {
      const d = 45 + i * 20;
      await touch('touchMove', [
        [cx - d, cy],
        [cx + d, cy],
      ]);
    }
    await touch('touchEnd', []);
    await expect.poll(scale).toBeGreaterThan(before * 2);
    // The cancelled draft did not become a label.
    expect(await stat(page, '레이블')).toBe(labels);
    // The viewer's own navigation is back once the fingers are up.
    const pinched = await scale();
    await page.mouse.move(cx, cy);
    await page.mouse.wheel(0, 600);
    await expect.poll(scale).toBeLessThan(pinched * 0.95);
  });
}

test('prediction overlay: dashed model output, score threshold, truth/prediction filter', async ({
  page,
}) => {
  await page.goto('/?src=gigapixel');
  await waitReady(page);
  expect(await stat(page, '레이블')).toBe('10,010');
  await openTab(page, '표시');
  await page.getByText('예측 결과 겹쳐 보기 (점선)').click();
  await expect
    .poll(async () => Number((await stat(page, '레이블')).replace(/,/g, '')))
    .toBeGreaterThan(18_000);
  type A = { id: string; data?: { prediction?: boolean; score: number } };
  type E = { getAll(): A[]; isVisible(id: string): boolean };
  const check = () =>
    page.evaluate(() => {
      const e = (window as unknown as { __annotix: E }).__annotix;
      const all = e.getAll();
      const preds = all.filter((a) => a.data?.prediction);
      const truth = all.filter((a) => !a.data?.prediction);
      const low = preds.filter((a) => (a.data?.score ?? 1) < 0.5);
      const high = preds.filter((a) => (a.data?.score ?? 0) >= 0.5);
      return {
        low: low.length,
        lowShown: low.filter((a) => e.isVisible(a.id)).length,
        highShown: high.filter((a) => e.isVisible(a.id)).length === high.length,
        truthShown: truth.filter((a) => e.isVisible(a.id)).length === truth.length,
        anyTruthShown: truth.some((a) => e.isVisible(a.id)),
      };
    });
  // Default threshold 0.5: low scorers hidden, the rest and all ground truth shown.
  const r = await check();
  expect(r.low).toBeGreaterThan(0);
  expect(r.lowShown).toBe(0);
  expect(r.highShown).toBe(true);
  expect(r.truthShown).toBe(true);
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'e2e/out/predictions.png' });
  await page.getByRole('button', { name: '예측만' }).click();
  await expect.poll(async () => (await check()).anyTruthShown).toBe(false);
  await page.getByText('예측 결과 겹쳐 보기 (점선)').click();
  await expect.poll(() => stat(page, '레이블')).toBe('10,010');
});
