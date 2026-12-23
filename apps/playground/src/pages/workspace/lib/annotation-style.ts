import type { StyleFunction } from '@annotix/pixi';

import { classColor } from '@/entities/annotation';

/** Class colors, class visibility and fill opacity are all just inputs to one style function. */
export function makeStyle(hidden: ReadonlySet<string>, fill: number): StyleFunction {
  return (a, s) => {
    const c = classColor(a.classId);
    return {
      visible: !hidden.has(a.classId ?? ''),
      stroke: s.selected ? 0xffffff : c,
      strokeWidth: s.selected ? 2.5 : s.hovered ? 2.5 : 1.5,
      fill: a.shape.type === 'polyline' ? null : c,
      fillAlpha: s.selected || s.hovered ? Math.min(1, fill + 0.23) : fill,
      pointRadius: 4,
    };
  };
}
