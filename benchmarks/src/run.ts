import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';

import type { Annotation, Rect } from '@annotix/core';
import {
  intersects,
  MaskData,
  maskToPolygons,
  minAreaRect,
  resolvePolygon,
  shapeBounds,
  simplifyFlat,
  SpatialIndex,
} from '@annotix/core';
import type { DrawContext, ShapeRenderer } from '@annotix/pixi';
import { buildDot, builtinShapes, MeshBuilder, packColor, resolveStyle } from '@annotix/pixi';

import { blob, IMAGE, makeAnnotations, random } from './data';
import { allResults, measure, record, toMarkdown } from './harness';

const quick = process.argv.includes('--quick');
const sizes = quick ? [10_000, 100_000] : [10_000, 100_000, 300_000];
const label = (n: number) => `${n / 1000}K`;
const kilobytes = (bytes: number) => Math.round(bytes / 102.4) / 10;

interface Item {
  id: string;
  bounds: Rect;
}

function itemsOf(annotations: readonly Annotation[]): Item[] {
  return annotations.map((annotation) => {
    const bounds = shapeBounds(annotation.shape);
    if (!bounds) throw new Error(`${annotation.id} has no bounds.`);
    return { id: annotation.id, bounds };
  });
}

// ---------------------------------------------------------------------------------------------

function indexBenchmarks(n: number): void {
  const group = `Spatial index, ${label(n)} annotations`;
  const annotations = makeAnnotations(n);
  const items = itemsOf(annotations);
  measure(group, 'bounds of every shape', () => itemsOf(annotations));
  measure(group, 'load', () => new SpatialIndex().load(items));

  const index = new SpatialIndex();
  index.load(items);
  const r = random(7);
  const at = (size: number): Rect => ({
    x: r() * (IMAGE.width - size),
    y: r() * (IMAGE.height - size),
    width: size,
    height: size,
  });

  // 10,000 px is 5% of the image per side: a view zoomed in to a few hundred annotations.
  let view = at(10_000);
  const nextView = () => {
    view = at(10_000);
  };
  const many = { iterations: 200, warmup: 20 };
  measure(group, 'visible annotations, view of 10,000² px', () => index.search(view), {
    ...many,
    setup: nextView,
  });
  measure(
    group,
    'the same with a loop over every annotation',
    () => items.filter((item) => intersects(item.bounds, view)),
    { iterations: 20, setup: nextView },
  );

  let point = at(8);
  const byId = new Map(annotations.map((annotation) => [annotation.id, annotation]));
  measure(
    group,
    'hit test at a point (index + exact shape)',
    () => {
      const x = point.x + 4;
      const y = point.y + 4;
      return index.search(point).filter((id) => {
        const annotation = byId.get(id);
        return annotation && rendererOf(annotation).hitTest(annotation.shape, x, y, 4);
      });
    },
    {
      ...many,
      setup: () => {
        point = at(8);
      },
    },
  );

  let next = 0;
  measure(
    group,
    'move 1 annotation',
    () => {
      const item = items[next++ % items.length];
      if (item) index.set(item.id, { ...item.bounds, x: item.bounds.x + 50 });
    },
    many,
  );
}

// ---------------------------------------------------------------------------------------------

function rendererOf(annotation: Annotation): ShapeRenderer {
  const renderer = builtinShapes[annotation.shape.type];
  if (!renderer) throw new Error(`No renderer for ${annotation.shape.type}.`);
  return renderer;
}

function meshBenchmarks(n: number): void {
  const group = `Mesh building, ${label(n)} annotations`;
  const annotations = makeAnnotations(n);
  const boxes = itemsOf(annotations);
  const style = resolveStyle({
    stroke: 0x3b82f6,
    strokeWidth: 1.5,
    fill: 0x3b82f6,
    fillAlpha: 0.1,
  });
  const context = (scale: number, simplified: boolean): DrawContext => ({
    scale,
    pixel: 1 / scale,
    simplified,
    state: {},
  });

  // The layer splits its geometry the same way: a mesh per part, not one for everything.
  const partVertices = 65_536;
  const build = (each: (out: MeshBuilder, index: number) => void): number => {
    const out = new MeshBuilder();
    let bytes = 0;
    const flush = () => {
      const mesh = out.take();
      if (!mesh) return;
      bytes +=
        mesh.positions.byteLength +
        mesh.offsets.byteLength +
        mesh.colors.byteLength +
        mesh.indices.byteLength;
    };
    for (let i = 0; i < annotations.length; i += 1) {
      each(out, i);
      if (out.vertexCount >= partVertices) flush();
    }
    flush();
    return bytes;
  };

  const full = context(1, false);
  const shapes = () =>
    build((out, i) => {
      const annotation = annotations[i];
      if (annotation) rendererOf(annotation).build?.(out, annotation.shape, style, full);
    });
  const color = packColor(0x3b82f6, 1);
  const dots = () =>
    build((out, i) => {
      const box = boxes[i];
      if (box) buildDot(out, box.bounds, color, 250);
    });

  const options = { iterations: 10, warmup: 2 };
  measure(group, 'full detail', shapes, options);
  measure(group, 'zoomed out (dots)', dots, options);
  record(group, 'geometry, full detail', Math.round(shapes() / 1024 ** 2), 'value: MB');
  record(group, 'geometry, dots', Math.round(dots() / 1024 ** 2), 'value: MB');
}

// ---------------------------------------------------------------------------------------------

function maskBenchmarks(): void {
  const group = 'Masks, 200,000 × 200,000 px image';
  let mask = new MaskData(IMAGE);
  const fresh = () => {
    mask = new MaskData(IMAGE);
  };
  const paintSquare = (target: MaskData, side: number) =>
    target.paintPolygon([
      [1000, 1000, 1000 + side, 1000, 1000 + side, 1000 + side, 1000, 1000 + side],
    ]);

  measure(
    group,
    'brush segment, radius 50 px',
    () => mask.paintStroke(5000, 5000, 5040, 5020, 50),
    {
      iterations: 200,
      warmup: 20,
      setup: fresh,
    },
  );
  measure(
    group,
    'brush segment, radius 2,000 px',
    () => mask.paintStroke(5000, 5000, 5400, 5200, 2000),
    { setup: fresh },
  );
  measure(group, 'fill a 40,000 × 40,000 px polygon', () => paintSquare(mask, 40_000), {
    iterations: 10,
    setup: fresh,
  });

  // Memory: what stays once idle tiles are compressed.
  fresh();
  paintSquare(mask, 40_000);
  mask.compact(-1);
  const square = mask.memory();
  record(
    group,
    'memory, 40,000 × 40,000 px polygon',
    kilobytes(square.rawBytes + square.compressedBytes),
    `value: KB (${square.tiles} tiles, ${square.uniformTiles} uniform; one byte per pixel would be 1.6 GB)`,
  );

  fresh();
  const r = random(5);
  for (let i = 0; i < 1000; i += 1)
    mask.paintPolygon([blob(r() * IMAGE.width, r() * IMAGE.height, 200, 40, r)]);
  mask.compact(-1);
  const cells = mask.memory();
  record(
    group,
    'memory, 1,000 blobs of 400 px',
    kilobytes(cells.rawBytes + cells.compressedBytes),
    `value: KB (${cells.tiles} tiles)`,
  );

  // Undo: a stroke over a mask that is already painted.
  fresh();
  paintSquare(mask, 20_000);
  const recorder = mask.record();
  mask.paintStroke(3000, 3000, 9000, 7000, 300, 0);
  const patch = recorder.end();
  record(
    group,
    'undo patch of a 7,200 px long stroke',
    kilobytes(patch.bytes),
    `value: KB (${patch.tiles.length} tiles)`,
  );
  let undone = false;
  measure(group, 'undo or redo that stroke', () => {
    mask.applyPatch(patch, undone ? 'redo' : 'undo');
    undone = !undone;
  });

  const outline = new MaskData(IMAGE);
  outline.paintPolygon([blob(10_000, 10_000, 1000, 60, random(9))]);
  measure(group, 'mask of 2,000 px to polygons', () => maskToPolygons(outline));
}

// ---------------------------------------------------------------------------------------------

function geometryBenchmarks(): void {
  const group = 'Polygon tools';
  for (const points of [100, 10_000]) {
    const ring = blob(5000, 5000, 4000, points, random(3));
    const name = `${points.toLocaleString('en-US')} points`;
    measure(group, `simplify, ${name}`, () => simplifyFlat(ring, 1));
    measure(group, `smallest rotated box, ${name}`, () => minAreaRect(ring));
  }
  const bow = [0, 0, 1000, 1000, 1000, 0, 0, 1000];
  measure(group, 'resolve a self-intersecting polygon', () => resolvePolygon([bow]), {
    iterations: 200,
    warmup: 20,
  });
}

// ---------------------------------------------------------------------------------------------

const started = Date.now();
for (const n of sizes) indexBenchmarks(n);
for (const n of sizes) meshBenchmarks(n);
maskBenchmarks();
geometryBenchmarks();

const environment = {
  Date: new Date().toISOString().slice(0, 10),
  Node: process.version,
  CPU: `${cpus()[0]?.model ?? 'unknown'} (${cpus().length} threads)`,
  Memory: `${Math.round(totalmem() / 1024 ** 3)} GB`,
  Mode: quick ? 'quick' : 'full',
  Duration: `${Math.round((Date.now() - started) / 1000)} s`,
  Note: 'Times are medians of repeated runs on the main thread; lower is better.',
};
const outDir = fileURLToPath(new URL('../results/', import.meta.url));
mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}latest.md`, toMarkdown(environment));
writeFileSync(
  `${outDir}latest.json`,
  JSON.stringify({ environment, results: allResults() }, null, 2),
);
console.log(`\nWrote ${outDir}latest.md`);
