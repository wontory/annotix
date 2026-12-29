// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createImageViewport } from '../src/image-viewport';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createImageViewport', () => {
  it('reports a failed request as a LOAD error', async () => {
    const cause = new TypeError('Failed to fetch');
    vi.stubGlobal('fetch', () => Promise.reject(cause));
    const element = document.createElement('div');
    await expect(createImageViewport({ element, source: '/image.png' })).rejects.toMatchObject({
      name: 'AnnotixError',
      code: 'LOAD',
      cause,
    });
  });

  it('reports an HTTP error once, without wrapping it', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve({ ok: false, status: 404 }));
    const element = document.createElement('div');
    await expect(createImageViewport({ element, source: '/image.png' })).rejects.toMatchObject({
      code: 'LOAD',
      message: 'Failed to load /image.png (404).',
    });
  });

  it('reports an image that cannot be decoded as a LOAD error', async () => {
    const cause = new Error('The source image could not be decoded.');
    vi.stubGlobal('createImageBitmap', () => Promise.reject(cause));
    const element = document.createElement('div');
    const source = new Blob(['not an image']);
    await expect(createImageViewport({ element, source })).rejects.toMatchObject({
      name: 'AnnotixError',
      code: 'LOAD',
      cause,
    });
  });

  it('reports an image element that is already broken as a LOAD error', async () => {
    const cause = new Error('The source image cannot be decoded.');
    // jsdom loads no images: the element is complete, with no size, as a broken one.
    const source = Object.assign(new Image(), { decode: () => Promise.reject(cause) });
    const element = document.createElement('div');
    await expect(createImageViewport({ element, source })).rejects.toMatchObject({
      name: 'AnnotixError',
      code: 'LOAD',
      cause,
    });
  });
});
