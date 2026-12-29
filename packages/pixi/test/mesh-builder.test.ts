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
    const builder = new MeshBuilder();
    builder.fillRect(0, 0, 10, 10, 1);
    expect(builder.vertexCount).toBe(4);
    builder.fillConvex([0, 0, 10, 0, 10, 10, 0, 10, 5, 12], 1);
    expect(builder.vertexCount).toBe(9);
    // Square with a square hole: 8 vertices.
    builder.fillPolygon(
      [
        [0, 0, 10, 0, 10, 10, 0, 10],
        [3, 3, 7, 3, 7, 7, 3, 7],
      ],
      1,
    );
    expect(builder.vertexCount).toBe(17);
    builder.stroke([0, 0, 10, 0, 10, 10], false, 1, 1);
    expect(builder.vertexCount).toBe(25);
    builder.stroke([0, 0, 10, 0, 10, 10], true, 1, 1);
    expect(builder.vertexCount).toBe(37);
    // Zero-length segments are skipped.
    builder.stroke([5, 5, 5, 5], false, 1, 1);
    expect(builder.vertexCount).toBe(37);
    builder.fillCircle(0, 0, 3, 1, 8);
    expect(builder.vertexCount).toBe(46);
    for (let i = 0; i < 5000; i++) builder.fillRect(i, 0, 1, 1, 1);
    expect(builder.vertexCount).toBe(46 + 20_000);
  });

  it('stores widths and radii as screen-px offsets, positions in image px', () => {
    const builder = new MeshBuilder();
    // A horizontal 2 px line: both ends sit on the line, offsets are ±1 px (64 steps per px).
    builder.stroke([0, 0, 100, 0], false, 2, 1);
    builder.fillSquare(50, 50, 4, 0.75, 1);
    const arrays = builder.take();
    if (!arrays) throw new Error('The mesh is empty.');
    const positions = [...arrays.positions];
    const offsets = [...arrays.offsets];
    expect(arrays.indices).toHaveLength(12);
    expect(positions.slice(0, 8)).toEqual([0, 0, 100, 0, 100, 0, 0, 0]);
    expect(offsets.slice(0, 8)).toEqual([-64, 64, 64, 64, 64, -64, -64, -64]);
    expect(positions.slice(8)).toEqual([46, 46, 54, 46, 54, 54, 46, 54]);
    expect(offsets.slice(8)).toEqual([-48, -48, 48, -48, 48, 48, -48, 48]);
    expect(builder.vertexCount).toBe(0);
  });
});
