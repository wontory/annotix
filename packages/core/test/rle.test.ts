import { describe, expect, it } from 'vitest';

import { rleDecode, rleEncode, rleValueAt } from '../src';
import { createRandom } from './helpers';

describe('rle', () => {
  it('round-trips and supports random access', () => {
    const data = new Uint8Array(1000);
    data.fill(255, 100, 600);
    data[700] = 12;
    const rle = rleEncode(data);
    expect(rle.length).toBeLessThan(20);
    expect([...rleDecode(rle, new Uint8Array(1000))]).toEqual([...data]);
    expect(rleValueAt(rle, 99)).toBe(0);
    expect(rleValueAt(rle, 100)).toBe(255);
    expect(rleValueAt(rle, 700)).toBe(12);
  });

  it('round-trips runs of every length, aligned or not', () => {
    const buffer = new Uint8Array(5000);
    const random = createRandom(11);
    let i = 0;
    while (i < buffer.length) {
      const length = 1 + Math.floor(random() * 37);
      const kind = random() * 3;
      buffer.fill(kind < 1 ? 0 : kind < 2 ? 255 : Math.floor(random() * 256), i, i + length);
      i += length;
    }
    for (const offset of [0, 1, 2, 3]) {
      const data = buffer.subarray(offset, 4000 + offset);
      expect(rleDecode(rleEncode(data), new Uint8Array(data.length))).toEqual(data);
    }
  });
});
