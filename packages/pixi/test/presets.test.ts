import type { Annotation } from '@annotix/core';
import { describe, expect, it } from 'vitest';
import { classStyle, compareStyle, ghostStyle } from '../src/presets';
import { resolveStyle } from '../src/style';

const box = (id: string, classId: string, data?: unknown): Annotation => ({
  id,
  classId,
  shape: { type: 'bbox', x: 0, y: 0, width: 10, height: 10 },
  data,
});

describe('style presets', () => {
  it('classStyle colours, hides and highlights', () => {
    const st = classStyle({ colors: { cat: 0xff0000 }, hidden: ['dog'] });
    expect(st(box('a', 'cat'), {})).toMatchObject({
      stroke: 0xff0000,
      fill: 0xff0000,
      visible: true,
    });
    expect(st(box('b', 'dog'), {}).visible).toBe(false);
    const sel = st(box('a', 'cat'), { selected: true });
    expect(sel.stroke).toBe(0xffffff);
    expect(sel.strokeWidth).toBe(2.5);
    // Unknown classes still get a colour.
    expect(st(box('c', 'bird'), {}).stroke).not.toBeUndefined();
  });

  it('compareStyle dashes predictions and applies the threshold', () => {
    const pred = (id: string, score: number) => box(id, 'cat', { pred: true, score });
    const data = (a: Annotation) => a.data as { pred?: boolean; score?: number } | undefined;
    const st = compareStyle({
      isPrediction: (a) => !!data(a)?.pred,
      score: (a) => data(a)?.score,
      minScore: 0.5,
      fadeByScore: true,
    });
    const gt = resolveStyle(st(box('g', 'cat'), {}));
    expect(gt.dash).toBeNull();
    const p = resolveStyle(st(pred('p', 0.8), {}));
    expect(p.dash).toEqual([6, 4]);
    expect(p.fill).toBeNull();
    expect(p.strokeAlpha).toBeCloseTo(0.8);
    expect(st(pred('q', 0.3), {}).visible).toBe(false);
    // Highlighted predictions are not faded.
    expect(resolveStyle(st(pred('p', 0.8), { hovered: true })).strokeAlpha).toBe(1);
    const onlyPred = compareStyle({ isPrediction: (a) => !!data(a)?.pred, show: 'predictions' });
    expect(onlyPred(box('g', 'cat'), {}).visible).toBe(false);
    expect(onlyPred(pred('p', 0.8), {}).visible ?? true).toBe(true);
  });

  it('ghostStyle fades and dashes flagged annotations only', () => {
    const st = ghostStyle(classStyle(), { alpha: 0.5 });
    expect(resolveStyle(st(box('a', 'cat'), {})).dash).toBeNull();
    const g = resolveStyle(st(box('a', 'cat'), { ghost: true }));
    expect(g.dash).toEqual([3, 3]);
    expect(g.strokeAlpha).toBeCloseTo(0.5);
    expect(g.fillAlpha).toBeCloseTo(0.075);
  });
});
