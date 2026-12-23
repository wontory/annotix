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
  selected?: boolean;
  hovered?: boolean;
  hidden?: boolean;
  /** Any extra flags your style function wants. */
  [flag: string]: boolean | undefined;
}

export type StyleFunction = (annotation: Annotation, state: AnnotationState) => Style;

export interface ResolvedStyle {
  stroke: number | string | null;
  strokeAlpha: number;
  strokeWidth: number;
  fill: number | string | null;
  fillAlpha: number;
  pointRadius: number;
  dash: readonly [number, number] | null;
  visible: boolean;
}

const PALETTE = [0x4c8dff, 0xff6b6b, 0x33c48d, 0xffb020, 0xb46cff, 0x22c3d6, 0xff7ac6, 0x9bd146];

function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export const defaultStyle: StyleFunction = (a, state) => {
  const color = PALETTE[hashString(a.classId ?? '') % PALETTE.length] as number;
  return {
    stroke: state.selected ? 0xffffff : color,
    strokeWidth: state.selected ? 2.5 : state.hovered ? 2 : 1.5,
    fill: color,
    fillAlpha: state.hovered || state.selected ? 0.3 : 0.15,
    pointRadius: 4,
  };
};

export function resolveStyle(s: Style): ResolvedStyle {
  return {
    stroke: s.stroke === undefined ? 0x4c8dff : s.stroke,
    strokeAlpha: s.strokeAlpha ?? 1,
    strokeWidth: s.strokeWidth ?? 1.5,
    fill: s.fill === undefined ? null : s.fill,
    fillAlpha: s.fillAlpha ?? 0.2,
    pointRadius: s.pointRadius ?? 4,
    dash: s.dash && s.dash[0] > 0 ? s.dash : null,
    visible: s.visible ?? true,
  };
}
