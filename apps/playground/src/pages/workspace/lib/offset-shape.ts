import type { Shape } from '@annotix/core';

/** The shape moved by (dx, dy) image px; masks stay put (they reference pixel data). */
export function offsetShape(shape: Shape, dx: number, dy: number): Shape {
  const mv = (pts: readonly number[]) => pts.map((v, i) => (i % 2 === 0 ? v + dx : v + dy));
  switch (shape.type) {
    case 'bbox':
      return { ...shape, x: (shape.x as number) + dx, y: (shape.y as number) + dy };
    case 'ellipse':
      return { ...shape, cx: (shape.cx as number) + dx, cy: (shape.cy as number) + dy };
    case 'polygon':
      return { ...shape, rings: (shape.rings as number[][]).map(mv) };
    case 'polyline':
    case 'keypoints':
      return { ...shape, points: mv(shape.points as number[]) };
    default:
      return shape;
  }
}
