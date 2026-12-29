import type { StyleFunction } from '@annotix/pixi';

import { classColor } from '@/entities/annotation';

/** Class colors, class visibility and fill opacity are all just inputs to one style function. */
export function makeStyle(hidden: ReadonlySet<string>, fill: number): StyleFunction {
  return (annotation, state) => {
    const color = classColor(annotation.classId);
    return {
      visible: !hidden.has(annotation.classId ?? ''),
      stroke: state.selected ? 0xffffff : color,
      strokeWidth: state.selected ? 2.5 : state.hovered ? 2.5 : 1.5,
      fill: annotation.shape.type === 'polyline' ? null : color,
      fillAlpha: state.selected || state.hovered ? Math.min(1, fill + 0.23) : fill,
      pointRadius: 4,
    };
  };
}
