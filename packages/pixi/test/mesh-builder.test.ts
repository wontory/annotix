import { describe, expect, it } from 'vitest';

import { MeshBuilder, packColor } from '../src/mesh-builder';

describe('packColor', () => {
  it('premultiplies into little-endian RGBA', () => {
    expect(packColor(0xff8000, 1)).toBe(0xff0080ff);
    expect(packColor(0xffffff, 0.5)).toBe(((128 << 24) | (128 << 16) | (128 << 8) | 128) >>> 0);
    expect(packColor('#ff0000', 1)).toBe(0xff0000ff);
    expect(packColor(0x123456, 0)).toBe(0);
  });
});

describe('MeshBuilder', () => {
  it('counts vertices for each primitive and grows past its first buffers', () => {
    const m = new MeshBuilder();
    m.fillRect(0, 0, 10, 10, 1);
    expect(m.vertexCount).toBe(4);
    m.fillConvex([0, 0, 10, 0, 10, 10, 0, 10, 5, 12], 1);
    expect(m.vertexCount).toBe(9);
    // Square with a square hole: 8 vertices.
    m.fillPolygon(
      [
        [0, 0, 10, 0, 10, 10, 0, 10],
        [3, 3, 7, 3, 7, 7, 3, 7],
      ],
      1,
    );
    expect(m.vertexCount).toBe(17);
    m.stroke([0, 0, 10, 0, 10, 10], false, 1, 1);
    expect(m.vertexCount).toBe(25);
    m.stroke([0, 0, 10, 0, 10, 10], true, 1, 1);
    expect(m.vertexCount).toBe(37);
    // Zero-length segments are skipped.
    m.stroke([5, 5, 5, 5], false, 1, 1);
    expect(m.vertexCount).toBe(37);
    m.fillCircle(0, 0, 3, 1, 8);
    expect(m.vertexCount).toBe(46);
    for (let i = 0; i < 5000; i++) m.fillRect(i, 0, 1, 1, 1);
    expect(m.vertexCount).toBe(46 + 20000);
  });

  it('stores widths and radii as screen-px offsets, positions in image px', () => {
    const m = new MeshBuilder();
    // A horizontal 2 px line: both ends sit on the line, offsets are ±1 px (64 steps per px).
    m.stroke([0, 0, 100, 0], false, 2, 1);
    m.fillSquare(50, 50, 4, 0.75, 1);
    const arrays = m.take();
    if (!arrays) throw new Error('empty mesh');
    const pos = Array.from(arrays.positions);
    const off = Array.from(arrays.offsets);
    expect(arrays.indices.length).toBe(12);
    expect(pos.slice(0, 8)).toEqual([0, 0, 100, 0, 100, 0, 0, 0]);
    expect(off.slice(0, 8)).toEqual([-64, 64, 64, 64, 64, -64, -64, -64]);
    expect(pos.slice(8)).toEqual([46, 46, 54, 46, 54, 54, 46, 54]);
    expect(off.slice(8)).toEqual([-48, -48, 48, -48, 48, 48, -48, 48]);
    expect(m.vertexCount).toBe(0);
  });
});
