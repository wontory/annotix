import { describe, expect, it } from 'vitest';

import { AnnotixError, isAnnotixError, MaskData } from '../src';

describe('AnnotixError', () => {
  it('tells errors apart by code', () => {
    const error = new AnnotixError('LOAD', 'Failed.', { cause: 'network' });
    expect(error).toMatchObject({ name: 'AnnotixError', code: 'LOAD', cause: 'network' });
    expect(isAnnotixError(error)).toBe(true);
    expect(isAnnotixError(error, 'LOAD')).toBe(true);
    expect(isAnnotixError(error, 'NOT_FOUND')).toBe(false);
    expect(isAnnotixError(new Error('Failed.'))).toBe(false);
  });

  it('is thrown for a tile of the wrong size', () => {
    const mask = new MaskData({ width: 64, height: 64 }, { tileSize: 32 });
    expect(() => mask.setTile(0, 0, new Uint8Array(3))).toThrow(
      expect.toSatisfy((error) => isAnnotixError(error, 'INVALID_ARGUMENT')),
    );
  });

  it('is thrown for a second recording', () => {
    const mask = new MaskData({ width: 64, height: 64 });
    mask.record();
    expect(() => mask.record()).toThrow(
      expect.toSatisfy((error) => isAnnotixError(error, 'INVALID_STATE')),
    );
  });
});
