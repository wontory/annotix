import {
  bboxBounds,
  bboxCorners,
  dashLine,
  ellipseBounds,
  hitBBox,
  hitEllipse,
  hitKeypoints,
  hitPolygon,
  hitPolyline,
  keypointsBounds,
  polygonBounds,
  polygonNeedsResolve,
  polylineBounds,
  resolvePolygon,
  simplifyFlat,
} from '@annotix/core';
import type {
  BBoxShape,
  EllipseShape,
  KeypointsShape,
  PolygonShape,
  PolylineShape,
  Rect,
} from '@annotix/core';
import type { Graphics } from 'pixi.js';

import { packColor } from './mesh-builder';
import type { MeshBuilder } from './mesh-builder';
import type { AnnotationState, ResolvedStyle } from './style';

/** Shapes smaller than this many screen px are drawn as a square dot when zoomed out. */
export const DOT_PX = 3;

export interface DrawContext {
  /** Screen px per image px. */
  readonly scale: number;
  /** Image px per screen px (1 / scale). Multiply screen-px sizes by this. */
  readonly pixel: number;
  /** True when drawing into a shared chunk at reduced detail. */
  readonly simplified: boolean;
  /**
   * State the shape is drawn in. Chunks draw the base look (no selected/hovered);
   * the highlight layer draws selected/hovered annotations on top.
   */
  readonly state: AnnotationState;
}

/**
 * Teaches the renderer a shape type. Built-in shapes are registered the same way,
 * so you can override them too.
 */
export interface ShapeRenderer<S = unknown> {
  bounds(shape: S): Rect;
  /** `tolerance` is in image px. */
  hitTest(shape: S, x: number, y: number, tolerance: number): boolean;
  /** Draws into `graphics` in image px. Do not call `graphics.clear()`: other shapes share it. */
  draw(graphics: Graphics, shape: S, style: ResolvedStyle, ctx: DrawContext): void;
  /** Rough vertex count, used to budget rebuild work per frame. Default 8. */
  cost?(shape: S): number;
  /**
   * Zoomed out, shapes under 3 screen px skip `draw` and become a square dot in their stroke
   * color, 4 vertices in the chunk mesh (far less memory and build time). Set false
   * for shapes that must always go through `draw`. Default true.
   */
  dot?: boolean;
  /**
   * Optional fast path for chunks: write triangles into `out` instead of drawing into a
   * Graphics. Far cheaper to build and to keep for hundreds of thousands of shapes. `draw`
   * is still used for the highlighted (selected/hovered) and freshly edited look.
   * Positions are image px, but stroke widths and point radii are screen px (`style`
   * values as they are): the mesh then stays right while zooming and is rebuilt far less.
   * `ctx.pixel` is only for detail decisions (simplifying, tiny-shape cut-offs).
   */
  build?(out: MeshBuilder, shape: S, style: ResolvedStyle, ctx: DrawContext): void;
}

/** Fill color of a style, or null when it has no fill. */
function fillOf(style: ResolvedStyle): number | null {
  return style.fill !== null && style.fillAlpha > 0 ? packColor(style.fill, style.fillAlpha) : null;
}

/** Stroke color and width (screen px) of a style, or null when it has no stroke. */
function strokeOf(style: ResolvedStyle): [number, number] | null {
  return style.stroke !== null && style.strokeWidth > 0 && style.strokeAlpha > 0
    ? [packColor(style.stroke, style.strokeAlpha), style.strokeWidth]
    : null;
}

/** An outline into a builder, dashed when the style says so. */
function buildLine(
  out: MeshBuilder,
  points: ArrayLike<number>,
  closed: boolean,
  stroke: [number, number],
  style: ResolvedStyle,
  ctx: DrawContext,
): void {
  if (style.dash)
    out.strokeDashed(points, closed, stroke[1], stroke[0], style.dash[0], style.dash[1], ctx.pixel);
  else out.stroke(points, closed, stroke[1], stroke[0]);
}

/**
 * A dot for a shape a few screen px across: its bounds' larger side, but at least 1.5 screen
 * px, also when zoomed out further after building.
 */
export function buildDot(out: MeshBuilder, bounds: Rect, color: number, pixel: number): void {
  const half = Math.max(0, Math.max(bounds.width, bounds.height) / 2 - 0.75 * pixel);
  out.fillSquare(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, half, 0.75, color);
}

/** `drawTiny` for builders. */
function buildTiny(out: MeshBuilder, bounds: Rect, style: ResolvedStyle, ctx: DrawContext): void {
  const color = packColor(style.stroke ?? style.fill ?? 0xffffff, Math.max(style.strokeAlpha, 0.6));
  buildDot(out, bounds, color, ctx.pixel);
}

/** Fills and outlines a closed outline (convex fill when `convex`). */
function buildClosed(
  out: MeshBuilder,
  points: readonly number[],
  convex: boolean,
  style: ResolvedStyle,
  ctx: DrawContext,
): void {
  const fill = fillOf(style);
  if (fill !== null) {
    if (convex) out.fillConvex(points, fill);
    else out.fillPolygon([points], fill);
  }
  const stroke = strokeOf(style);
  if (stroke) buildLine(out, points, true, stroke, style, ctx);
}

export function fillAndStroke(
  graphics: Graphics,
  style: ResolvedStyle,
  ctx: DrawContext,
  closed = true,
): void {
  if (closed && style.fill !== null && style.fillAlpha > 0)
    graphics.fill({ color: style.fill, alpha: style.fillAlpha });
  if (style.stroke !== null && style.strokeWidth > 0 && style.strokeAlpha > 0) {
    graphics.stroke({
      color: style.stroke,
      alpha: style.strokeAlpha,
      width: style.strokeWidth * ctx.pixel,
      alignment: 0.5,
    });
  }
}

/**
 * Fills (when `fill` and closed) and outlines a path given as a flat point list, with
 * dashes when the style has them. Solid outlines go through `fillAndStroke` unchanged.
 */
export function drawPath(
  graphics: Graphics,
  points: readonly number[],
  closed: boolean,
  style: ResolvedStyle,
  ctx: DrawContext,
  fill = true,
): void {
  if (points.length < 4) return;
  const tracePath = () => {
    if (closed) graphics.poly(points.slice(), true);
    else {
      graphics.moveTo(points[0] ?? 0, points[1] ?? 0);
      for (let i = 2; i + 1 < points.length; i += 2)
        graphics.lineTo(points[i] ?? 0, points[i + 1] ?? 0);
    }
  };
  if (!style.dash) {
    tracePath();
    fillAndStroke(graphics, fill ? style : { ...style, fill: null }, ctx, closed);
    return;
  }
  if (closed && fill && style.fill !== null && style.fillAlpha > 0) {
    graphics.poly(points.slice(), true);
    graphics.fill({ color: style.fill, alpha: style.fillAlpha });
  }
  if (style.stroke === null || style.strokeWidth <= 0 || style.strokeAlpha <= 0) return;
  const dashes = dashLine(points, closed, style.dash[0] * ctx.pixel, style.dash[1] * ctx.pixel);
  if (dashes.length === 0) return;
  for (const dash of dashes) {
    graphics.moveTo(dash[0] ?? 0, dash[1] ?? 0);
    for (let i = 2; i + 1 < dash.length; i += 2) graphics.lineTo(dash[i] ?? 0, dash[i + 1] ?? 0);
  }
  graphics.stroke({
    color: style.stroke,
    alpha: style.strokeAlpha,
    width: style.strokeWidth * ctx.pixel,
    alignment: 0.5,
  });
}

function drawTiny(graphics: Graphics, bounds: Rect, style: ResolvedStyle, ctx: DrawContext): void {
  const side = Math.max(bounds.width, bounds.height, ctx.pixel * 1.5);
  graphics.rect(
    bounds.x + bounds.width / 2 - side / 2,
    bounds.y + bounds.height / 2 - side / 2,
    side,
    side,
  );
  graphics.fill({
    color: style.stroke ?? style.fill ?? 0xffffff,
    alpha: Math.max(style.strokeAlpha, 0.6),
  });
}

const isTiny = (bounds: Rect, ctx: DrawContext) =>
  ctx.simplified && Math.max(bounds.width, bounds.height) * ctx.scale < DOT_PX;

function ellipsePoints(shape: EllipseShape, ctx: DrawContext): number[] {
  const screenR = Math.max(shape.rx, shape.ry) * ctx.scale;
  const count = Math.max(12, Math.min(128, Math.ceil(screenR / 2)));
  const rotation = shape.rotation ?? 0;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    const x = Math.cos(angle) * shape.rx;
    const y = Math.sin(angle) * shape.ry;
    out.push(shape.cx + x * cos - y * sin, shape.cy + x * sin + y * cos);
  }
  return out;
}

const bbox: ShapeRenderer<BBoxShape> = {
  bounds: bboxBounds,
  hitTest: hitBBox,
  draw(graphics, shape, style, ctx) {
    if (isTiny(bboxBounds(shape), ctx)) return drawTiny(graphics, bboxBounds(shape), style, ctx);
    if (shape.rotation || style.dash)
      return drawPath(graphics, bboxCorners(shape), true, style, ctx);
    graphics.rect(shape.x, shape.y, shape.width, shape.height);
    fillAndStroke(graphics, style, ctx);
  },
  build(out, shape, style, ctx) {
    const bounds = bboxBounds(shape);
    if (isTiny(bounds, ctx)) return buildTiny(out, bounds, style, ctx);
    const points = shape.rotation
      ? bboxCorners(shape)
      : [
          shape.x,
          shape.y,
          shape.x + shape.width,
          shape.y,
          shape.x + shape.width,
          shape.y + shape.height,
          shape.x,
          shape.y + shape.height,
        ];
    buildClosed(out, points, true, style, ctx);
  },
  cost: () => 4,
};

const ellipse: ShapeRenderer<EllipseShape> = {
  bounds: ellipseBounds,
  hitTest: hitEllipse,
  draw(graphics, shape, style, ctx) {
    const bounds = ellipseBounds(shape);
    if (isTiny(bounds, ctx)) return drawTiny(graphics, bounds, style, ctx);
    if (shape.rotation || style.dash)
      return drawPath(graphics, ellipsePoints(shape, ctx), true, style, ctx);
    graphics.ellipse(shape.cx, shape.cy, shape.rx, shape.ry);
    fillAndStroke(graphics, style, ctx);
  },
  build(out, shape, style, ctx) {
    const bounds = ellipseBounds(shape);
    if (isTiny(bounds, ctx)) return buildTiny(out, bounds, style, ctx);
    buildClosed(out, ellipsePoints(shape, ctx), true, style, ctx);
  },
  cost: () => 32,
};

/** Resolved simple polygons, or `null` when the shape is already simple. Cached per shape object. */
const resolvedCache = new WeakMap<PolygonShape, number[][][] | null>();

function resolved(shape: PolygonShape): number[][][] | null {
  let result = resolvedCache.get(shape);
  if (result === undefined) {
    result = polygonNeedsResolve(shape.rings) ? resolvePolygon(shape.rings) : null;
    resolvedCache.set(shape, result);
  }
  return result;
}

/** Simple polygons to fill. Plain polygons pass straight through (no clipping cost). */
function resolvedFill(
  shape: PolygonShape,
  simplifiedOuter: readonly number[],
  tolerance: number,
): readonly (readonly (readonly number[])[])[] {
  const result = resolved(shape);
  if (!result) return [[simplifiedOuter]];
  return tolerance > 0
    ? result.map((poly) => poly.map((ring) => simplifyFlat(ring, tolerance, true)))
    : result;
}

const polygon: ShapeRenderer<PolygonShape> = {
  bounds: polygonBounds,
  hitTest: hitPolygon,
  draw(graphics, shape, style, ctx) {
    const bounds = polygonBounds(shape);
    if (isTiny(bounds, ctx)) return drawTiny(graphics, bounds, style, ctx);
    const tolerance = ctx.simplified ? ctx.pixel * 0.5 : 0;
    const rings =
      tolerance > 0 ? shape.rings.map((ring) => simplifyFlat(ring, tolerance, true)) : shape.rings;
    const outer = rings[0];
    if (!outer || outer.length < 6) return;
    if (style.fill !== null && style.fillAlpha > 0) {
      // Triangulation needs simple polygons: crossing edges or holes are resolved first
      // (nonzero outer minus holes), cached per shape object.
      for (const poly of resolvedFill(shape, outer, tolerance)) {
        const [shell, ...holes] = poly;
        if (!shell) continue;
        graphics.poly(shell.slice(), true);
        graphics.fill({ color: style.fill, alpha: style.fillAlpha });
        for (const hole of holes) {
          graphics.poly(hole.slice(), true);
          graphics.cut();
        }
      }
    }
    for (const ring of rings) drawPath(graphics, ring, true, style, ctx, false);
  },
  build(out, shape, style, ctx) {
    const bounds = polygonBounds(shape);
    if (isTiny(bounds, ctx)) return buildTiny(out, bounds, style, ctx);
    const tolerance = ctx.simplified ? ctx.pixel * 0.5 : 0;
    const rings =
      tolerance > 0 ? shape.rings.map((ring) => simplifyFlat(ring, tolerance, true)) : shape.rings;
    const outer = rings[0];
    if (!outer || outer.length < 6) return;
    const fill = fillOf(style);
    if (fill !== null)
      for (const poly of resolvedFill(shape, outer, tolerance)) out.fillPolygon(poly, fill);
    const stroke = strokeOf(style);
    if (stroke) for (const ring of rings) buildLine(out, ring, true, stroke, style, ctx);
  },
  cost: (shape) => shape.rings.reduce((total, ring) => total + ring.length / 2, 0),
};

const polyline: ShapeRenderer<PolylineShape> = {
  bounds: polylineBounds,
  hitTest: hitPolyline,
  draw(graphics, shape, style, ctx) {
    const bounds = polylineBounds(shape);
    if (isTiny(bounds, ctx)) return drawTiny(graphics, bounds, style, ctx);
    const points = ctx.simplified ? simplifyFlat(shape.points, ctx.pixel * 0.5) : shape.points;
    drawPath(graphics, points, false, style, ctx);
  },
  build(out, shape, style, ctx) {
    const bounds = polylineBounds(shape);
    if (isTiny(bounds, ctx)) return buildTiny(out, bounds, style, ctx);
    const points = ctx.simplified ? simplifyFlat(shape.points, ctx.pixel * 0.5) : shape.points;
    const stroke = strokeOf(style);
    if (points.length >= 4 && stroke) buildLine(out, points, false, stroke, style, ctx);
  },
  cost: (shape) => shape.points.length / 2,
};

const keypoints: ShapeRenderer<KeypointsShape> = {
  bounds: keypointsBounds,
  hitTest: hitKeypoints,
  draw(graphics, shape, style, ctx) {
    const bounds = keypointsBounds(shape);
    const radius = style.pointRadius * ctx.pixel;
    const color = style.stroke ?? style.fill ?? 0xffffff;
    // Too small to tell points apart: one dot the size of a point, so zooming out
    // merges the skeleton smoothly instead of swapping it for a differently sized square.
    if (
      ctx.simplified &&
      Math.max(bounds.width, bounds.height) * ctx.scale < style.pointRadius * 2
    ) {
      graphics.circle(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, radius);
      graphics.fill({ color });
      return;
    }
    const visibilityAt = (i: number) => shape.visibility?.[i] ?? 2;
    if (shape.edges && shape.edges.length > 0 && style.stroke !== null && style.dash) {
      for (const [from, to] of shape.edges) {
        if (visibilityAt(from) === 0 || visibilityAt(to) === 0) continue;
        const points = shape.points;
        const segment = [
          points[from * 2] ?? 0,
          points[from * 2 + 1] ?? 0,
          points[to * 2] ?? 0,
          points[to * 2 + 1] ?? 0,
        ];
        drawPath(graphics, segment, false, style, ctx);
      }
    } else if (shape.edges && shape.edges.length > 0 && style.stroke !== null) {
      for (const [from, to] of shape.edges) {
        if (visibilityAt(from) === 0 || visibilityAt(to) === 0) continue;
        graphics.moveTo(shape.points[from * 2] ?? 0, shape.points[from * 2 + 1] ?? 0);
        graphics.lineTo(shape.points[to * 2] ?? 0, shape.points[to * 2 + 1] ?? 0);
      }
      fillAndStroke(graphics, style, ctx, false);
    }
    for (let i = 0; i + 1 < shape.points.length; i += 2) {
      const visibility = visibilityAt(i / 2);
      if (visibility === 0) continue;
      graphics.circle(shape.points[i] ?? 0, shape.points[i + 1] ?? 0, radius);
      graphics.fill({ color, alpha: visibility === 1 ? 0.4 : 1 });
    }
  },
  build(out, shape, style, ctx) {
    const bounds = keypointsBounds(shape);
    const radius = style.pointRadius;
    const rgb = style.stroke ?? style.fill ?? 0xffffff;
    const solid = packColor(rgb, 1);
    if (
      ctx.simplified &&
      Math.max(bounds.width, bounds.height) * ctx.scale < style.pointRadius * 2
    ) {
      out.fillCircle(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, radius, solid, 8);
      return;
    }
    const visibilityAt = (i: number) => shape.visibility?.[i] ?? 2;
    const stroke = strokeOf(style);
    if (shape.edges && shape.edges.length > 0 && stroke) {
      for (const [from, to] of shape.edges) {
        if (visibilityAt(from) === 0 || visibilityAt(to) === 0) continue;
        const segment = [
          shape.points[from * 2] ?? 0,
          shape.points[from * 2 + 1] ?? 0,
          shape.points[to * 2] ?? 0,
          shape.points[to * 2 + 1] ?? 0,
        ];
        buildLine(out, segment, false, stroke, style, ctx);
      }
    }
    const faint = packColor(rgb, 0.4);
    const segments = Math.max(8, Math.min(24, Math.ceil(style.pointRadius * 2)));
    for (let i = 0; i + 1 < shape.points.length; i += 2) {
      const visibility = visibilityAt(i / 2);
      if (visibility === 0) continue;
      out.fillCircle(
        shape.points[i] ?? 0,
        shape.points[i + 1] ?? 0,
        radius,
        visibility === 1 ? faint : solid,
        segments,
      );
    }
  },
  cost: (shape) => shape.points.length * 8,
};

export const builtinShapes: Record<string, ShapeRenderer> = {
  bbox,
  ellipse,
  polygon,
  polyline,
  keypoints,
};
