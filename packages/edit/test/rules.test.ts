import type {
  BBoxShape,
  EllipseShape,
  KeypointsShape,
  MaskShape,
  PolygonShape,
} from '@annotix/core';
import { describe, expect, it } from 'vitest';

import {
  bboxRule,
  ellipseRule,
  keypointsRule,
  maskRule,
  polygonRule,
  polylineRule,
} from '../src/rules';
import type { DragInput } from '../src/rules';

const input = (
  handleId: string,
  kind: string,
  current: [number, number],
  extra: Partial<DragInput> = {},
): DragInput => ({
  handle: { id: handleId, kind, point: [0, 0] },
  start: [0, 0],
  current,
  shift: false,
  alt: false,
  pixel: 1,
  ...extra,
});

const box: BBoxShape = { type: 'bbox', x: 0, y: 0, width: 100, height: 50 };

describe('bboxRule', () => {
  it('has 8 resize handles and a rotate handle', () => {
    const handles = bboxRule.handles(box, { pixel: 1 });
    expect(handles.filter((handle) => handle.kind === 'resize')).toHaveLength(8);
    expect(handles.find((handle) => handle.kind === 'rotate')?.point[1]).toBeLessThan(0);
  });

  it('resizes from the opposite corner', () => {
    const shape = bboxRule.drag(box, input('1,1', 'resize', [150, 80]));
    expect(shape).toMatchObject({ x: 0, y: 0, width: 150, height: 80 });
  });

  it('flips when dragged past the anchor', () => {
    const shape = bboxRule.drag(box, input('1,0', 'resize', [-20, 0]));
    expect(shape.x).toBeCloseTo(-20);
    expect(shape.width).toBeCloseTo(20);
    expect(shape.height).toBe(50);
  });

  it('keeps the ratio with shift and resizes around the center with alt', () => {
    const shape = bboxRule.drag(box, input('1,1', 'resize', [200, 60], { shift: true }));
    expect(shape.width / shape.height).toBeCloseTo(2);
    expect(shape.x).toBeCloseTo(0);
    const a = bboxRule.drag(box, input('1,0', 'resize', [70, 25], { alt: true }));
    expect(a.x + a.width / 2).toBeCloseTo(50);
    expect(a.width).toBeCloseTo(40);
  });

  it('rotates, snapping with shift', () => {
    const shape = bboxRule.drag(box, input('rotate', 'rotate', [150, 25]));
    expect(shape.rotation).toBeCloseTo(Math.PI / 2);
    const snapped = bboxRule.drag(box, input('rotate', 'rotate', [60, -100], { shift: true }));
    expect(((snapped.rotation ?? 0) / (Math.PI / 12)) % 1).toBeCloseTo(0);
  });

  it('resizes in the rotated frame', () => {
    const rotated: BBoxShape = { ...box, rotation: Math.PI / 2 };
    // Local +x now points down: the right-edge handle is at the bottom (center 50,25 + 50 down).
    const shape = bboxRule.drag(rotated, input('1,0', 'resize', [50, 125]));
    expect(shape.width).toBeCloseTo(150);
    expect(shape.height).toBeCloseTo(50);
    expect(shape.rotation).toBeCloseTo(Math.PI / 2);
  });
});

describe('ellipseRule', () => {
  it('resizes radii', () => {
    const shape: EllipseShape = { type: 'ellipse', cx: 0, cy: 0, rx: 10, ry: 5 };
    const resized = ellipseRule.drag(shape, input('1,0', 'resize', [30, 0]));
    expect(resized.rx).toBeCloseTo(20);
    expect(resized.cx).toBeCloseTo(10);
  });
});

describe('polygonRule and polylineRule', () => {
  const tri: PolygonShape = { type: 'polygon', rings: [[0, 0, 100, 0, 0, 100]] };

  it('moves, inserts and removes vertices', () => {
    const moved = polygonRule.drag(tri, input('v:0:1', 'vertex', [120, 10]));
    expect(moved.rings[0]).toEqual([0, 0, 120, 10, 0, 100]);
    const inserted = polygonRule.drag(tri, input('m:0:0', 'insert', [50, -10]));
    expect(inserted.rings[0]).toEqual([0, 0, 50, -10, 100, 0, 0, 100]);
    expect(
      polygonRule.remove?.(tri, { id: 'v:0:0', kind: 'vertex', point: [0, 0] }),
    ).toBeUndefined();
    const removed = polygonRule.remove?.(
      { ...tri, rings: inserted.rings },
      { id: 'v:0:1', kind: 'vertex', point: [0, 0] },
    );
    expect(removed?.rings[0]).toEqual([0, 0, 100, 0, 0, 100]);
  });

  it('scales all points from the opposite corner', () => {
    const shape = polygonRule.drag(tri, input('s:1,1', 'resize', [200, 200]));
    expect(shape.rings[0]).toEqual([0, 0, 200, 0, 0, 200]);
  });

  it('offers midpoints only for segments long enough on screen', () => {
    const line = { type: 'polyline' as const, points: [0, 0, 10, 0, 100, 0] };
    const mids = polylineRule
      .handles(line, { pixel: 1 })
      .filter((handle) => handle.kind === 'insert');
    expect(mids.map((handle) => handle.id)).toEqual(['m:0:1']);
  });

  it('translates', () => {
    expect(polygonRule.translate?.(tri, 5, 5).rings[0]).toEqual([5, 5, 105, 5, 5, 105]);
  });
});

describe('maskRule', () => {
  it('moves by a whole-pixel offset and has no handles', () => {
    const shape: MaskShape = { type: 'mask', maskId: 'm' };
    expect(maskRule.handles(shape, { pixel: 1 })).toEqual([]);
    const moved = maskRule.translate?.(shape, 10.4, -3.6);
    expect(moved?.offset).toEqual([10, -4]);
    expect(maskRule.translate?.(moved ?? shape, 0.6, 0)?.offset).toEqual([11, -4]);
  });
});

describe('keypointsRule', () => {
  const shape: KeypointsShape = { type: 'keypoints', points: [0, 0, 10, 0, 20, 0] };

  it('cycles visibility instead of removing points', () => {
    const remove = (shape: KeypointsShape, i: number) => {
      const next = keypointsRule.remove?.(shape, { id: `v:0:${i}`, kind: 'vertex', point: [0, 0] });
      if (!next) throw new Error('The shape was removed.');
      return next;
    };
    const a = remove(shape, 1);
    expect(a.points).toHaveLength(6);
    expect(a.visibility).toEqual([2, 1, 2]);
    const b = remove(a, 1);
    expect(b.visibility).toEqual([2, 0, 2]);
    expect(remove(b, 1).visibility).toEqual([2, 2, 2]);
    expect(
      keypointsRule.remove?.(shape, { id: 's:1,1', kind: 'resize', point: [0, 0] }),
    ).toBeUndefined();
  });

  it('marks handles of occluded and unlabeled points', () => {
    const handles = keypointsRule.handles({ ...shape, visibility: [2, 1, 0] }, { pixel: 1 });
    expect(handles.slice(0, 3).map((handle) => handle.look)).toEqual([
      undefined,
      'faded',
      'hollow',
    ]);
  });
});
