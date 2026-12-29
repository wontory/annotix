import type { Annotation } from '@annotix/core';

import { defaultStyle } from './style';
import type { AnnotationState, Style, StyleFunction } from './style';

type Color = number | string;

export interface ClassStyleOptions {
  /** Color per class id, or a function. Classes without one use the default palette. */
  colors?: Readonly<Record<string, Color>> | ((classId: string | undefined) => Color | undefined);
  /** Class ids not drawn at all. */
  hidden?: ReadonlySet<string> | readonly string[];
  /** Fill opacity at rest; hovered and selected add 0.15. Default 0.15. */
  fillAlpha?: number;
  /** Outline width at rest, screen px; hovered adds 0.5, selected 1. Default 1.5. */
  strokeWidth?: number;
  /** Outline of selected shapes. Default white. */
  selectedStroke?: Color;
  /** Keypoint radius, screen px. Default 4. */
  pointRadius?: number;
}

/** Class colors, hidden classes and the usual hover/selection look. */
export function classStyle(options: ClassStyleOptions = {}): StyleFunction {
  const { colors } = options;
  const hidden = new Set(options.hidden ?? []);
  const fillAlpha = options.fillAlpha ?? 0.15;
  const width = options.strokeWidth ?? 1.5;
  const colorOf = (annotation: Annotation, state: AnnotationState): Color => {
    const color =
      typeof colors === 'function'
        ? colors(annotation.classId)
        : colors?.[annotation.classId ?? ''];
    return color ?? defaultStyle(annotation, state).fill ?? 0xffffff;
  };
  return (annotation, state) => {
    const color = colorOf(annotation, state);
    const lit = state.selected || state.hovered;
    return {
      visible: !hidden.has(annotation.classId ?? ''),
      stroke: state.selected ? (options.selectedStroke ?? 0xffffff) : color,
      strokeWidth: width + (state.selected ? 1 : state.hovered ? 0.5 : 0),
      fill: annotation.shape.type === 'polyline' ? null : color,
      fillAlpha: Math.min(1, fillAlpha + (lit ? 0.15 : 0)),
      pointRadius: options.pointRadius ?? 4,
    };
  };
}

export interface CompareStyleOptions {
  /** Which annotations are model predictions; the rest are ground truth. */
  isPrediction: (annotation: Annotation) => boolean;
  /** Confidence of a prediction, 0–1. Needed for `minScore` and `fadeByScore`. */
  score?: (annotation: Annotation) => number | undefined;
  /** Predictions scoring below this are hidden. Default 0 (all shown). */
  minScore?: number;
  /** Fade predictions by their score (a 0.3 prediction at 30% opacity, never below 0.2). Default false. */
  fadeByScore?: boolean;
  /** What to draw. Default `'both'`. */
  show?: 'both' | 'truth' | 'predictions';
  /** Look of ground truth, and the starting point for predictions. Default `classStyle()`. */
  base?: StyleFunction;
  /** Changes for predictions on top of `base`. Default: dashed `[6, 4]`, no fill. */
  prediction?: Style | ((annotation: Annotation, state: AnnotationState, base: Style) => Style);
}

/**
 * Ground truth against model output on one image: predictions dashed and unfilled by
 * default, filtered by a score threshold. Call `engine.setStyle` with a new one when the
 * options change (e.g. the threshold slider moves).
 */
export function compareStyle(options: CompareStyleOptions): StyleFunction {
  const base = options.base ?? classStyle();
  const show = options.show ?? 'both';
  const minScore = options.minScore ?? 0;
  const over = options.prediction ?? { dash: [6, 4] as const, fill: null };
  return (annotation, state) => {
    const style = base(annotation, state);
    if (!options.isPrediction(annotation))
      return show === 'predictions' ? { ...style, visible: false } : style;
    if (show === 'truth') return { ...style, visible: false };
    const score = options.score?.(annotation);
    if (score !== undefined && score < minScore) return { ...style, visible: false };
    const patch =
      typeof over === 'function' ? over(annotation, state, style) : { ...style, ...over };
    if (!options.fadeByScore || score === undefined || state.selected || state.hovered)
      return patch;
    const k = Math.max(0.2, Math.min(1, score));
    return {
      ...patch,
      strokeAlpha: (patch.strokeAlpha ?? 1) * k,
      fillAlpha: (patch.fillAlpha ?? 0.2) * k,
    };
  };
}

export interface GhostStyleOptions {
  /** State flag marking ghosts. Default `'ghost'`. */
  flag?: string;
  /** Opacity multiplier. Default 0.35. */
  alpha?: number;
  /** Outline dashes, screen px, or null for solid. Default `[3, 3]`. */
  dash?: readonly [number, number] | null;
}

/**
 * Onion skin: annotations flagged as ghosts (e.g. the previous and next video frame, added
 * under their own ids with `engine.setState(ids, { ghost: true })`) are drawn faint and
 * dashed under the current ones. Keep them out of hit tests with a `filter`.
 */
export function ghostStyle(base: StyleFunction, options: GhostStyleOptions = {}): StyleFunction {
  const flag = options.flag ?? 'ghost';
  const alpha = options.alpha ?? 0.35;
  const dash = options.dash === undefined ? ([3, 3] as const) : options.dash;
  return (annotation, state) => {
    const style = base(annotation, state);
    if (!state[flag]) return style;
    return {
      ...style,
      strokeAlpha: (style.strokeAlpha ?? 1) * alpha,
      fillAlpha: (style.fillAlpha ?? 0.2) * alpha,
      dash,
    };
  };
}
