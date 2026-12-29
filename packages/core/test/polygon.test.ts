import { describe, expect, it } from 'vitest';

import {
  MaskData,
  pointInPolygon,
  polygonArea,
  polygonDifference,
  polygonIntersection,
  polygonNeedsResolve,
  polygonUnion,
  resolvePolygon,
  ringSelfIntersects,
} from '../src';

const pentagram = (cx: number, cy: number, radius: number) => {
  const points: number[] = [];
  for (let i = 0; i < 5; i++) {
    const angle = -Math.PI / 2 + (i * 4 * Math.PI) / 5;
    points.push(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
  }
  return points;
};
const square = (x: number, y: number, size: number) => [
  x,
  y,
  x + size,
  y,
  x + size,
  y + size,
  x,
  y + size,
];

describe('fill rule', () => {
  it('detects crossing edges', () => {
    expect(ringSelfIntersects(pentagram(0, 0, 100))).toBe(true);
    expect(ringSelfIntersects(square(0, 0, 10))).toBe(false);
    expect(polygonNeedsResolve([square(0, 0, 10)])).toBe(false);
  });

  it('matches a brute-force crossing test on small and large rings', () => {
    const cross = (ring: number[], i: number, j: number) => {
      const count = ring.length / 2;
      const pointAt = (k: number): [number, number] => [
        ring[(k % count) * 2] ?? 0,
        ring[(k % count) * 2 + 1] ?? 0,
      ];
      const [ax, ay] = pointAt(i);
      const [bx, by] = pointAt(i + 1);
      const [cx, cy] = pointAt(j);
      const [dx, dy] = pointAt(j + 1);
      const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
      const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
      const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
      return d1 * d2 < 0 && d3 * d4 < 0;
    };
    const naive = (ring: number[]) => {
      const count = ring.length / 2;
      for (let i = 0; i < count; i++)
        for (let j = i + 2; j < count; j++)
          if (!(i === 0 && j === count - 1) && cross(ring, i, j)) return true;
      return false;
    };
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let crossing = 0;
    for (let k = 0; k < 600; k++) {
      // Both code paths: up to 128 vertices pairwise, above that the sweep.
      const count = 4 + Math.floor(rnd() * (k % 2 ? 40 : 300));
      const ring: number[] = [];
      const wobble = k % 3 === 0 ? 1 : 0.3;
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;
        const rad = 100 * (1 - wobble / 2 + rnd() * wobble);
        ring.push(
          Math.round(Math.cos(angle) * rad + (k % 5 === 0 ? rnd() * 80 : 0)),
          Math.round(Math.sin(angle) * rad),
        );
      }
      const want = naive(ring);
      if (want) crossing++;
      expect(ringSelfIntersects(ring)).toBe(want);
    }
    expect(crossing).toBeGreaterThan(50);
    expect(crossing).toBeLessThan(550);
  });

  it('treats a pentagram as a filled star (nonzero), center included', () => {
    const star = [pentagram(500, 500, 400)];
    expect(pointInPolygon(star, 500, 500)).toBe(true);
    expect(pointInPolygon(star, 500, 120)).toBe(true); // top arm
    expect(pointInPolygon(star, 200, 250)).toBe(false); // gap between arms
  });

  it('resolves a pentagram into one simple 10-vertex outline', () => {
    const result = resolvePolygon([pentagram(0, 0, 100)]);
    expect(result).toHaveLength(1);
    expect(result[0]?.[0]?.length).toBe(20);
    expect(ringSelfIntersects(result[0]?.[0] ?? [])).toBe(false);
  });

  it('computes the filled area of a star, not the signed shoelace sum', () => {
    // Regular pentagram area = 5·(1/2)·R·r_in·sin(36°)·2 with inner radius R·sin(18°)/sin(126°)
    const radius = 100;
    const rIn = (radius * Math.sin(Math.PI / 10)) / Math.sin((7 * Math.PI) / 10);
    const expected = 10 * 0.5 * radius * rIn * Math.sin(Math.PI / 5);
    expect(polygonArea([pentagram(0, 0, radius)])).toBeCloseTo(expected, 3);
  });

  it('holes subtract', () => {
    expect(polygonArea([square(0, 0, 10), square(2, 2, 4)])).toBeCloseTo(84);
    expect(pointInPolygon([square(0, 0, 10), square(2, 2, 4)], 3, 3)).toBe(false);
  });

  it('masks rasterize stars with the same rule', () => {
    const mask = new MaskData({ width: 1000, height: 1000 }, { tileSize: 1000 });
    mask.paintPolygon([pentagram(500, 500, 400)]);
    expect(mask.getValue(500, 500)).toBe(255);
    expect(mask.getValue(200, 250)).toBe(0);
    mask.paintPolygon([square(0, 0, 100), square(20, 20, 40)], 128);
    expect(mask.getValue(10, 10)).toBe(128);
    expect(mask.getValue(30, 30)).toBe(0);
  });
});

describe('polygon boolean ops', () => {
  const sq = (x: number, y: number, size: number) => [
    [x, y, x + size, y, x + size, y + size, x, y + size],
  ];
  it('union, difference, intersection', () => {
    const union = polygonUnion(sq(0, 0, 10), sq(5, 0, 10));
    expect(union).toHaveLength(1);
    expect(polygonArea(union[0] ?? [])).toBeCloseTo(150);
    const difference = polygonDifference(sq(0, 0, 10), sq(2, 2, 4));
    expect(difference[0]).toHaveLength(2); // outer + hole
    expect(polygonArea(difference[0] ?? [])).toBeCloseTo(84);
    const i = polygonIntersection(sq(0, 0, 10), sq(5, 5, 10));
    expect(polygonArea(i[0] ?? [])).toBeCloseTo(25);
    expect(polygonUnion(sq(0, 0, 1), sq(5, 5, 1))).toHaveLength(2);
  });
});
