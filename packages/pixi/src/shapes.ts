import {
  type BBoxShape,
  bboxBounds,
  bboxCorners,
  dashLine,
  type EllipseShape,
  ellipseBounds,
  hitBBox,
  hitEllipse,
  hitKeypoints,
  hitPolygon,
  hitPolyline,
  type KeypointsShape,
  keypointsBounds,
  type PolygonShape,
  type PolylineShape,
  polygonBounds,
  polygonNeedsResolve,
  polylineBounds,
  type Rect,
  resolvePolygon,
  simplifyFlat,
} from '@annotix/core';
import type { Graphics } from 'pixi.js';
import { type MeshBuilder, packColor } from './mesh-builder';
import type { AnnotationState, ResolvedStyle } from './style';

export interface DrawContext {
  /** Screen px per image px. */
  scale: number;
  /** Image px per screen px (1 / scale). Multiply screen-px sizes by this. */
  pixel: number;
  /** True when drawing into a shared chunk at reduced detail. */
  simplified: boolean;
  /**
   * State the shape is drawn in. Chunks draw the base look (no selected/hovered);
   * the highlight layer draws selected/hovered annotations on top.
   */
  state: AnnotationState;
}

/**
 * Teaches the renderer a shape type. Built-in shapes are registered the same way,
 * so you can override them too.
 */
export interface ShapeRenderer<S = unknown> {
  bounds(shape: S): Rect;
  /** `tolerance` is in image px. */
  hitTest(shape: S, x: number, y: number, tolerance: number): boolean;
  /** Draw into `g` in image px. Don't call `g.clear()`: other shapes share it. */
  draw(g: Graphics, shape: S, style: ResolvedStyle, ctx: DrawContext): void;
  /** Rough vertex count, used to budget rebuild work per frame. Default 8. */
  cost?(shape: S): number;
  /**
   * Zoomed out, shapes under 3 screen px skip `draw` and become a square dot in their stroke
   * colour, 4 vertices in the chunk mesh (far less memory and build time). Set false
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

/** Fill colour of a style, or null when it has no fill. */
function fillOf(style: ResolvedStyle): number | null {
  return style.fill !== null && style.fillAlpha > 0 ? packColor(style.fill, style.fillAlpha) : null;
}

/** Stroke colour and width (screen px) of a style, or null when it has no stroke. */
function strokeOf(style: ResolvedStyle): [number, number] | null {
  return style.stroke !== null && style.strokeWidth > 0 && style.strokeAlpha > 0
    ? [packColor(style.stroke, style.strokeAlpha), style.strokeWidth]
    : null;
}

/** An outline into a builder, dashed when the style says so. */
function buildLine(
  out: MeshBuilder,
  pts: ArrayLike<number>,
  closed: boolean,
  st: [number, number],
  style: ResolvedStyle,
  ctx: DrawContext,
): void {
  if (style.dash)
    out.strokeDashed(pts, closed, st[1], st[0], style.dash[0], style.dash[1], ctx.pixel);
  else out.stroke(pts, closed, st[1], st[0]);
}

/**
 * A dot for a shape a few screen px across: its bounds' larger side, but at least 1.5 screen
 * px, also when zoomed out further after building.
 */
export function buildDot(out: MeshBuilder, b: Rect, color: number, pixel: number): void {
  const half = Math.max(0, Math.max(b.width, b.height) / 2 - 0.75 * pixel);
  out.fillSquare(b.x + b.width / 2, b.y + b.height / 2, half, 0.75, color);
}

/** `drawTiny` for builders. */
function buildTiny(out: MeshBuilder, b: Rect, style: ResolvedStyle, ctx: DrawContext): void {
  const color = packColor(style.stroke ?? style.fill ?? 0xffffff, Math.max(style.strokeAlpha, 0.6));
  buildDot(out, b, color, ctx.pixel);
}

/** Fill and outline a closed outline (convex fill when `convex`). */
function buildClosed(
  out: MeshBuilder,
  pts: readonly number[],
  convex: boolean,
  style: ResolvedStyle,
  ctx: DrawContext,
): void {
  const fill = fillOf(style);
  if (fill !== null) {
    if (convex) out.fillConvex(pts, fill);
    else out.fillPolygon([pts], fill);
  }
  const st = strokeOf(style);
  if (st) buildLine(out, pts, true, st, style, ctx);
}

export function fillAndStroke(
  g: Graphics,
  style: ResolvedStyle,
  ctx: DrawContext,
  closed = true,
): void {
  if (closed && style.fill !== null && style.fillAlpha > 0)
    g.fill({ color: style.fill, alpha: style.fillAlpha });
  if (style.stroke !== null && style.strokeWidth > 0 && style.strokeAlpha > 0) {
    g.stroke({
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
  g: Graphics,
  pts: readonly number[],
  closed: boolean,
  style: ResolvedStyle,
  ctx: DrawContext,
  fill = true,
): void {
  if (pts.length < 4) return;
  const tracePath = () => {
    if (closed) g.poly(pts as number[], true);
    else {
      g.moveTo(pts[0] as number, pts[1] as number);
      for (let i = 2; i + 1 < pts.length; i += 2) g.lineTo(pts[i] as number, pts[i + 1] as number);
    }
  };
  if (!style.dash) {
    tracePath();
    fillAndStroke(g, fill ? style : { ...style, fill: null }, ctx, closed);
    return;
  }
  if (closed && fill && style.fill !== null && style.fillAlpha > 0) {
    g.poly(pts as number[], true);
    g.fill({ color: style.fill, alpha: style.fillAlpha });
  }
  if (style.stroke === null || style.strokeWidth <= 0 || style.strokeAlpha <= 0) return;
  const dashes = dashLine(pts, closed, style.dash[0] * ctx.pixel, style.dash[1] * ctx.pixel);
  if (!dashes.length) return;
  for (const d of dashes) {
    g.moveTo(d[0] as number, d[1] as number);
    for (let i = 2; i + 1 < d.length; i += 2) g.lineTo(d[i] as number, d[i + 1] as number);
  }
  g.stroke({
    color: style.stroke,
    alpha: style.strokeAlpha,
    width: style.strokeWidth * ctx.pixel,
    alignment: 0.5,
  });
}

/** Shapes smaller than this many screen px are drawn as a dot-sized rect. */
const TINY = 3;

function drawTiny(g: Graphics, b: Rect, style: ResolvedStyle, ctx: DrawContext): void {
  const s = Math.max(b.width, b.height, ctx.pixel * 1.5);
  g.rect(b.x + b.width / 2 - s / 2, b.y + b.height / 2 - s / 2, s, s);
  g.fill({
    color: style.stroke ?? style.fill ?? 0xffffff,
    alpha: Math.max(style.strokeAlpha, 0.6),
  });
}

const isTiny = (b: Rect, ctx: DrawContext) =>
  ctx.simplified && Math.max(b.width, b.height) * ctx.scale < TINY;

function ellipsePoints(s: EllipseShape, ctx: DrawContext): number[] {
  const screenR = Math.max(s.rx, s.ry) * ctx.scale;
  const n = Math.max(12, Math.min(128, Math.ceil(screenR / 2)));
  const r = s.rotation ?? 0;
  const c = Math.cos(r);
  const sn = Math.sin(r);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const x = Math.cos(t) * s.rx;
    const y = Math.sin(t) * s.ry;
    out.push(s.cx + x * c - y * sn, s.cy + x * sn + y * c);
  }
  return out;
}

const bbox: ShapeRenderer<BBoxShape> = {
  bounds: bboxBounds,
  hitTest: hitBBox,
  draw(g, s, style, ctx) {
    if (isTiny(bboxBounds(s), ctx)) return drawTiny(g, bboxBounds(s), style, ctx);
    if (s.rotation || style.dash) return drawPath(g, bboxCorners(s), true, style, ctx);
    g.rect(s.x, s.y, s.width, s.height);
    fillAndStroke(g, style, ctx);
  },
  build(out, s, style, ctx) {
    const b = bboxBounds(s);
    if (isTiny(b, ctx)) return buildTiny(out, b, style, ctx);
    const pts = s.rotation
      ? bboxCorners(s)
      : [s.x, s.y, s.x + s.width, s.y, s.x + s.width, s.y + s.height, s.x, s.y + s.height];
    buildClosed(out, pts, true, style, ctx);
  },
  cost: () => 4,
};

const ellipse: ShapeRenderer<EllipseShape> = {
  bounds: ellipseBounds,
  hitTest: hitEllipse,
  draw(g, s, style, ctx) {
    const b = ellipseBounds(s);
    if (isTiny(b, ctx)) return drawTiny(g, b, style, ctx);
    if (s.rotation || style.dash) return drawPath(g, ellipsePoints(s, ctx), true, style, ctx);
    g.ellipse(s.cx, s.cy, s.rx, s.ry);
    fillAndStroke(g, style, ctx);
  },
  build(out, s, style, ctx) {
    const b = ellipseBounds(s);
    if (isTiny(b, ctx)) return buildTiny(out, b, style, ctx);
    buildClosed(out, ellipsePoints(s, ctx), true, style, ctx);
  },
  cost: () => 32,
};

/** Resolved simple polygons, or `null` when the shape is already simple. Cached per shape object. */
const resolvedCache = new WeakMap<PolygonShape, number[][][] | null>();

function resolved(s: PolygonShape): number[][][] | null {
  let res = resolvedCache.get(s);
  if (res === undefined) {
    res = polygonNeedsResolve(s.rings) ? resolvePolygon(s.rings) : null;
    resolvedCache.set(s, res);
  }
  return res;
}

/** Simple polygons to fill. Plain polygons pass straight through (no clipping cost). */
function resolvedFill(
  s: PolygonShape,
  simplifiedOuter: readonly number[],
  tol: number,
): readonly (readonly (readonly number[])[])[] {
  const res = resolved(s);
  if (!res) return [[simplifiedOuter]];
  return tol > 0 ? res.map((poly) => poly.map((r) => simplifyFlat(r, tol, true))) : res;
}

const polygon: ShapeRenderer<PolygonShape> = {
  bounds: polygonBounds,
  hitTest: hitPolygon,
  draw(g, s, style, ctx) {
    const b = polygonBounds(s);
    if (isTiny(b, ctx)) return drawTiny(g, b, style, ctx);
    const tol = ctx.simplified ? ctx.pixel * 0.5 : 0;
    const rings = tol > 0 ? s.rings.map((r) => simplifyFlat(r, tol, true)) : s.rings;
    const outer = rings[0];
    if (!outer || outer.length < 6) return;
    if (style.fill !== null && style.fillAlpha > 0) {
      // Triangulation needs simple polygons: crossing edges or holes are resolved first
      // (nonzero outer minus holes), cached per shape object.
      for (const poly of resolvedFill(s, outer, tol)) {
        g.poly(poly[0] as number[], true);
        g.fill({ color: style.fill, alpha: style.fillAlpha });
        for (let i = 1; i < poly.length; i++) {
          g.poly(poly[i] as number[], true);
          g.cut();
        }
      }
    }
    for (const ring of rings) drawPath(g, ring as number[], true, style, ctx, false);
  },
  build(out, s, style, ctx) {
    const b = polygonBounds(s);
    if (isTiny(b, ctx)) return buildTiny(out, b, style, ctx);
    const tol = ctx.simplified ? ctx.pixel * 0.5 : 0;
    const rings = tol > 0 ? s.rings.map((r) => simplifyFlat(r, tol, true)) : s.rings;
    const outer = rings[0];
    if (!outer || outer.length < 6) return;
    const fill = fillOf(style);
    if (fill !== null) for (const poly of resolvedFill(s, outer, tol)) out.fillPolygon(poly, fill);
    const st = strokeOf(style);
    if (st) for (const ring of rings) buildLine(out, ring, true, st, style, ctx);
  },
  cost: (s) => s.rings.reduce((n, r) => n + r.length / 2, 0),
};

const polyline: ShapeRenderer<PolylineShape> = {
  bounds: polylineBounds,
  hitTest: hitPolyline,
  draw(g, s, style, ctx) {
    const b = polylineBounds(s);
    if (isTiny(b, ctx)) return drawTiny(g, b, style, ctx);
    const pts = ctx.simplified ? simplifyFlat(s.points, ctx.pixel * 0.5) : s.points;
    drawPath(g, pts as number[], false, style, ctx);
  },
  build(out, s, style, ctx) {
    const b = polylineBounds(s);
    if (isTiny(b, ctx)) return buildTiny(out, b, style, ctx);
    const pts = ctx.simplified ? simplifyFlat(s.points, ctx.pixel * 0.5) : s.points;
    const st = strokeOf(style);
    if (pts.length >= 4 && st) buildLine(out, pts, false, st, style, ctx);
  },
  cost: (s) => s.points.length / 2,
};

const keypoints: ShapeRenderer<KeypointsShape> = {
  bounds: keypointsBounds,
  hitTest: hitKeypoints,
  draw(g, s, style, ctx) {
    const b = keypointsBounds(s);
    const r = style.pointRadius * ctx.pixel;
    const color = style.stroke ?? style.fill ?? 0xffffff;
    // Too small to tell points apart: one dot the size of a point, so zooming out
    // merges the skeleton smoothly instead of swapping it for a differently sized square.
    if (ctx.simplified && Math.max(b.width, b.height) * ctx.scale < style.pointRadius * 2) {
      g.circle(b.x + b.width / 2, b.y + b.height / 2, r);
      g.fill({ color });
      return;
    }
    const vis = (i: number) => s.visibility?.[i] ?? 2;
    if (s.edges?.length && style.stroke !== null && style.dash) {
      for (const [a, c] of s.edges) {
        if (vis(a) === 0 || vis(c) === 0) continue;
        const p = s.points;
        const seg = [p[a * 2], p[a * 2 + 1], p[c * 2], p[c * 2 + 1]] as number[];
        drawPath(g, seg, false, style, ctx);
      }
    } else if (s.edges?.length && style.stroke !== null) {
      for (const [a, c] of s.edges) {
        if (vis(a) === 0 || vis(c) === 0) continue;
        g.moveTo(s.points[a * 2] as number, s.points[a * 2 + 1] as number);
        g.lineTo(s.points[c * 2] as number, s.points[c * 2 + 1] as number);
      }
      fillAndStroke(g, style, ctx, false);
    }
    for (let i = 0; i + 1 < s.points.length; i += 2) {
      const v = vis(i / 2);
      if (v === 0) continue;
      g.circle(s.points[i] as number, s.points[i + 1] as number, r);
      g.fill({ color, alpha: v === 1 ? 0.4 : 1 });
    }
  },
  build(out, s, style, ctx) {
    const b = keypointsBounds(s);
    const r = style.pointRadius;
    const rgb = style.stroke ?? style.fill ?? 0xffffff;
    const solid = packColor(rgb, 1);
    if (ctx.simplified && Math.max(b.width, b.height) * ctx.scale < style.pointRadius * 2) {
      out.fillCircle(b.x + b.width / 2, b.y + b.height / 2, r, solid, 8);
      return;
    }
    const vis = (i: number) => s.visibility?.[i] ?? 2;
    const st = strokeOf(style);
    if (s.edges?.length && st) {
      for (const [a, c] of s.edges) {
        if (vis(a) === 0 || vis(c) === 0) continue;
        const seg = [
          s.points[a * 2] as number,
          s.points[a * 2 + 1] as number,
          s.points[c * 2] as number,
          s.points[c * 2 + 1] as number,
        ];
        buildLine(out, seg, false, st, style, ctx);
      }
    }
    const faint = packColor(rgb, 0.4);
    const segs = Math.max(8, Math.min(24, Math.ceil(style.pointRadius * 2)));
    for (let i = 0; i + 1 < s.points.length; i += 2) {
      const v = vis(i / 2);
      if (v === 0) continue;
      out.fillCircle(
        s.points[i] as number,
        s.points[i + 1] as number,
        r,
        v === 1 ? faint : solid,
        segs,
      );
    }
  },
  cost: (s) => s.points.length * 8,
};

export const builtinShapes: Record<string, ShapeRenderer<never>> = {
  bbox,
  ellipse,
  polygon,
  polyline,
  keypoints,
} as unknown as Record<string, ShapeRenderer<never>>;
