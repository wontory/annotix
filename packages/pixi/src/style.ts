import type { Annotation } from '@annotix/core';

/** Colors are 0xRRGGBB numbers or CSS strings. Widths and radii are in screen CSS pixels. */
export interface Style {
  stroke?: number | string | null;
  strokeAlpha?: number;
  strokeWidth?: number;
  fill?: number | string | null;
  fillAlpha?: number;
  /** Keypoint radius. */
  pointRadius?: number;
  /**
   * Dashed outline: `[on, off]` screen px, e.g. `[6, 4]` for predictions or other frames.
   * Default `null` (solid). Dashed shapes are rebuilt when the zoom changes, so use it for
   * the shapes that need it rather than for everything.
   */
  dash?: readonly [number, number] | null;
  visible?: boolean;
}

export interface AnnotationState {
  readonly selected?: boolean;
  readonly hovered?: boolean;
  readonly hidden?: boolean;
  /** Any extra flags your style function wants. */
  readonly [flag: string]: boolean | undefined;
}

export type StyleFunction = (annotation: Annotation, state: AnnotationState) => Style;

export interface ResolvedStyle {
  readonly stroke: number | string | null;
  readonly strokeAlpha: number;
  readonly strokeWidth: number;
  readonly fill: number | string | null;
  readonly fillAlpha: number;
  readonly pointRadius: number;
  readonly dash: readonly [number, number] | null;
  readonly visible: boolean;
}

const PALETTE = [0x4c8dff, 0xff6b6b, 0x33c48d, 0xffb020, 0xb46cff, 0x22c3d6, 0xff7ac6, 0x9bd146];

function hashString(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

export function defaultStyle(annotation: Annotation, state: AnnotationState): Style {
  const color = PALETTE[hashString(annotation.classId ?? '') % PALETTE.length] ?? 0;
  return {
    stroke: state.selected ? 0xffffff : color,
    strokeWidth: state.selected ? 2.5 : state.hovered ? 2 : 1.5,
    fill: color,
    fillAlpha: state.hovered || state.selected ? 0.3 : 0.15,
    pointRadius: 4,
  };
}

export function resolveStyle(style: Style): ResolvedStyle {
  return {
    stroke: style.stroke === undefined ? 0x4c8dff : style.stroke,
    strokeAlpha: style.strokeAlpha ?? 1,
    strokeWidth: style.strokeWidth ?? 1.5,
    fill: style.fill === undefined ? null : style.fill,
    fillAlpha: style.fillAlpha ?? 0.2,
    pointRadius: style.pointRadius ?? 4,
    dash: style.dash && style.dash[0] > 0 ? style.dash : null,
    visible: style.visible ?? true,
  };
}
