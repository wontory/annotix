import type { Annotation } from '@annotix/core';
import { type AnnotationState, defaultStyle, type Style, type StyleFunction } from './style';

type Color = number | string;

export interface ClassStyleOptions {
  /** Colour per class id, or a function. Classes without one use the default palette. */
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

/** Class colours, hidden classes and the usual hover/selection look. */
export function classStyle(options: ClassStyleOptions = {}): StyleFunction {
  const { colors } = options;
  const hidden = new Set(options.hidden ?? []);
  const fillAlpha = options.fillAlpha ?? 0.15;
  const width = options.strokeWidth ?? 1.5;
  const colorOf = (a: Annotation, s: AnnotationState): Color => {
    const c = typeof colors === 'function' ? colors(a.classId) : colors?.[a.classId ?? ''];
    return c ?? (defaultStyle(a, s).fill as Color);
  };
  return (a, s) => {
    const color = colorOf(a, s);
    const lit = s.selected || s.hovered;
    return {
      visible: !hidden.has(a.classId ?? ''),
      stroke: s.selected ? (options.selectedStroke ?? 0xffffff) : color,
      strokeWidth: width + (s.selected ? 1 : s.hovered ? 0.5 : 0),
      fill: a.shape.type === 'polyline' ? null : color,
      fillAlpha: Math.min(1, fillAlpha + (lit ? 0.15 : 0)),
      pointRadius: options.pointRadius ?? 4,
    };
  };
}

export interface CompareStyleOptions {
  /** Which annotations are model predictions; the rest are ground truth. */
  isPrediction: (a: Annotation) => boolean;
  /** Confidence of a prediction, 0–1. Needed for `minScore` and `fadeByScore`. */
  score?: (a: Annotation) => number | undefined;
  /** Predictions scoring below this are hidden. Default 0 (all shown). */
  minScore?: number;
  /** Fade predictions by their score (a 0.3 prediction at 30% opacity, never below 0.2). Default false. */
  fadeByScore?: boolean;
  /** What to draw. Default `'both'`. */
  show?: 'both' | 'truth' | 'predictions';
  /** Look of ground truth, and the starting point for predictions. Default `classStyle()`. */
  base?: StyleFunction;
  /** Changes for predictions on top of `base`. Default: dashed `[6, 4]`, no fill. */
  prediction?: Style | ((a: Annotation, state: AnnotationState, base: Style) => Style);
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
  return (a, s) => {
    const b = base(a, s);
    if (!options.isPrediction(a)) return show === 'predictions' ? { ...b, visible: false } : b;
    if (show === 'truth') return { ...b, visible: false };
    const score = options.score?.(a);
    if (score !== undefined && score < minScore) return { ...b, visible: false };
    const p = typeof over === 'function' ? over(a, s, b) : { ...b, ...over };
    if (!options.fadeByScore || score === undefined || s.selected || s.hovered) return p;
    const k = Math.max(0.2, Math.min(1, score));
    return {
      ...p,
      strokeAlpha: (p.strokeAlpha ?? 1) * k,
      fillAlpha: (p.fillAlpha ?? 0.2) * k,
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
  return (a, s) => {
    const b = base(a, s);
    if (!s[flag]) return b;
    return {
      ...b,
      strokeAlpha: (b.strokeAlpha ?? 1) * alpha,
      fillAlpha: (b.fillAlpha ?? 0.2) * alpha,
      dash,
    };
  };
}
