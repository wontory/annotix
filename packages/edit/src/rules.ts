import type {
  BBoxShape,
  EllipseShape,
  KeypointsShape,
  MaskShape,
  Point,
  PolygonShape,
  PolylineShape,
  Shape,
} from '@annotix/core';

/** A draggable point on the shape being edited. */
export interface EditHandle {
  /** Unique within the shape, e.g. `'1,-1'`, `'rotate'`, `'v:0:12'`. */
  id: string;
  /** Built-in kinds get a built-in look; anything else is drawn by your `drawHandle`. */
  kind: 'resize' | 'rotate' | 'vertex' | 'insert' | (string & {});
  /** Image px. */
  point: Point;
  /** CSS cursor while hovering it. */
  cursor?: string;
  /**
   * Built-in vertex look variants: `'faded'` (half-transparent, e.g. an occluded keypoint) or
   * `'hollow'` (outline only, e.g. a keypoint not labeled). Default: solid.
   */
  look?: 'faded' | 'hollow';
}

export interface DragInput {
  handle: EditHandle;
  /** Pointer position (image px) when the drag started. */
  start: Point;
  /** Current pointer position (image px). */
  current: Point;
  /** Keep aspect ratio / snap angles. */
  shift: boolean;
  /** Resize from the center. */
  alt: boolean;
  /** Image px per screen px. */
  pixel: number;
}

/**
 * How one shape type is edited. Register your own for custom shapes, or replace a built-in.
 * `drag` always gets the shape as it was when the drag started, so it can be a pure function.
 */
// oxlint-disable-next-line typescript/no-explicit-any -- rules are keyed by shape type at runtime
export interface EditRule<S extends Shape = any> {
  handles(shape: S, ctx: { pixel: number }): EditHandle[];
  drag(shape: S, input: DragInput): S;
  /** Body drag. Omit to make the shape immovable. */
  translate?(shape: S, dx: number, dy: number): S;
  /** Delete a handle (Alt+click or double-click), e.g. a vertex. Return null to refuse. */
  remove?(shape: S, handle: EditHandle): S | null;
  /** Outline drawn while editing (image px, closed). Default: none. */
  frame?(shape: S): Point[];
}

// ---------- oriented boxes (bbox, ellipse) ----------

interface Frame {
  cx: number;
  cy: number;
  hw: number;
  hh: number;
  r: number;
}

const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];

function resizeCursor(sx: number, sy: number, r: number): string {
  // Direction of the handle from the center, rotated, mapped to the nearest of 4 cursors.
  const a = Math.atan2(sy, sx) + r;
  const idx = Math.round((a / Math.PI) * 4) % 4;
  return RESIZE_CURSORS[(idx + 4) % 4] as string;
}

const toWorld = (f: Frame, lx: number, ly: number): Point => {
  const c = Math.cos(f.r);
  const s = Math.sin(f.r);
  return [f.cx + lx * c - ly * s, f.cy + lx * s + ly * c];
};

const toLocal = (f: Frame, p: Point): [number, number] => {
  const c = Math.cos(f.r);
  const s = Math.sin(f.r);
  const dx = p[0] - f.cx;
  const dy = p[1] - f.cy;
  return [dx * c + dy * s, -dx * s + dy * c];
};

function frameHandles(f: Frame, pixel: number, rotatable: boolean): EditHandle[] {
  const out: EditHandle[] = [];
  for (const sy of [-1, 0, 1])
    for (const sx of [-1, 0, 1]) {
      if (!sx && !sy) continue;
      out.push({
        id: `${sx},${sy}`,
        kind: 'resize',
        point: toWorld(f, sx * f.hw, sy * f.hh),
        cursor: resizeCursor(sx, sy, f.r),
      });
    }
  if (rotatable)
    out.push({
      id: 'rotate',
      kind: 'rotate',
      point: toWorld(f, 0, -f.hh - 28 * pixel),
      cursor: 'grab',
    });
  return out;
}

function dragFrame(f: Frame, input: DragInput): Frame {
  const { handle } = input;
  if (handle.id === 'rotate') {
    let r = Math.atan2(input.current[1] - f.cy, input.current[0] - f.cx) + Math.PI / 2;
    if (input.shift) r = Math.round(r / (Math.PI / 12)) * (Math.PI / 12);
    return { ...f, r };
  }
  const [sx, sy] = handle.id.split(',').map(Number) as [number, number];
  const [px, py] = toLocal(f, input.current);
  // Each axis: from the anchor (opposite side, or the center with Alt) to the pointer.
  const axis = (s: number, p: number, half: number): [number, number] => {
    if (!s) return [0, half];
    if (input.alt) return [0, Math.abs(p)];
    const anchor = -s * half;
    return [(anchor + p) / 2, Math.abs(p - anchor) / 2];
  };
  let [lx, hw] = axis(sx, px, f.hw);
  let [ly, hh] = axis(sy, py, f.hh);
  if (input.shift && f.hw > 0 && f.hh > 0) {
    // Uniform scale by the dominant axis (edge handles scale the other axis around the center).
    const k = sx && sy ? Math.max(hw / f.hw, hh / f.hh) : sx ? hw / f.hw : hh / f.hh;
    hw = f.hw * k;
    hh = f.hh * k;
    // Keep the anchor (opposite side) fixed: center = anchor + s * newHalf.
    if (sx && !input.alt) lx = sx * (hw - f.hw);
    if (sy && !input.alt) ly = sy * (hh - f.hh);
    if (!sx) lx = 0;
    if (!sy) ly = 0;
  }
  const [cx, cy] = toWorld(f, lx, ly);
  return { cx, cy, hw, hh, r: f.r };
}

const bboxFrame = (s: BBoxShape): Frame => ({
  cx: s.x + s.width / 2,
  cy: s.y + s.height / 2,
  hw: s.width / 2,
  hh: s.height / 2,
  r: s.rotation ?? 0,
});

const fromBBoxFrame = (s: BBoxShape, f: Frame): BBoxShape => ({
  ...s,
  x: f.cx - f.hw,
  y: f.cy - f.hh,
  width: f.hw * 2,
  height: f.hh * 2,
  ...(f.r || s.rotation !== undefined ? { rotation: f.r } : {}),
});

const frameOutline = (f: Frame): Point[] => [
  toWorld(f, -f.hw, -f.hh),
  toWorld(f, f.hw, -f.hh),
  toWorld(f, f.hw, f.hh),
  toWorld(f, -f.hw, f.hh),
];

export const bboxRule: EditRule<BBoxShape> = {
  handles: (s, ctx) => frameHandles(bboxFrame(s), ctx.pixel, true),
  drag: (s, input) => fromBBoxFrame(s, dragFrame(bboxFrame(s), input)),
  translate: (s, dx, dy) => ({ ...s, x: s.x + dx, y: s.y + dy }),
};

const ellipseFrame = (s: EllipseShape): Frame => ({
  cx: s.cx,
  cy: s.cy,
  hw: s.rx,
  hh: s.ry,
  r: s.rotation ?? 0,
});

export const ellipseRule: EditRule<EllipseShape> = {
  handles: (s, ctx) => frameHandles(ellipseFrame(s), ctx.pixel, true),
  drag: (s, input) => {
    const f = dragFrame(ellipseFrame(s), input);
    return {
      ...s,
      cx: f.cx,
      cy: f.cy,
      rx: f.hw,
      ry: f.hh,
      ...(f.r || s.rotation !== undefined ? { rotation: f.r } : {}),
    };
  },
  translate: (s, dx, dy) => ({ ...s, cx: s.cx + dx, cy: s.cy + dy }),
  frame: (s) => frameOutline(ellipseFrame(s)),
};

// ---------- point lists (polygon, polyline, keypoints) ----------

const moveFlat = (pts: readonly number[], dx: number, dy: number) =>
  pts.map((v, i) => (i % 2 === 0 ? v + dx : v + dy));

function flatBounds(lists: readonly (readonly number[])[]) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const pts of lists)
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const x = pts[i] as number;
      const y = pts[i + 1] as number;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  return { x0, y0, x1, y1 };
}

/** Axis-aligned frame through the scale handles. */
function boundsFrame(lists: readonly (readonly number[])[]): Point[] {
  const b = flatBounds(lists);
  return [
    [b.x0, b.y0],
    [b.x1, b.y0],
    [b.x1, b.y1],
    [b.x0, b.y1],
  ];
}

/** Corner handles that scale every point relative to the opposite corner (Alt: the center). */
function scaleHandles(lists: readonly (readonly number[])[]): EditHandle[] {
  const b = flatBounds(lists);
  if (!(b.x1 > b.x0) && !(b.y1 > b.y0)) return [];
  return [
    { id: 's:-1,-1', kind: 'resize', point: [b.x0, b.y0], cursor: 'nwse-resize' },
    { id: 's:1,-1', kind: 'resize', point: [b.x1, b.y0], cursor: 'nesw-resize' },
    { id: 's:1,1', kind: 'resize', point: [b.x1, b.y1], cursor: 'nwse-resize' },
    { id: 's:-1,1', kind: 'resize', point: [b.x0, b.y1], cursor: 'nesw-resize' },
  ];
}

function scaleLists<T extends readonly (readonly number[])[]>(
  lists: T,
  input: DragInput,
): number[][] {
  const b = flatBounds(lists);
  const [sx, sy] = input.handle.id.slice(2).split(',').map(Number) as [number, number];
  const ax = input.alt ? (b.x0 + b.x1) / 2 : sx > 0 ? b.x0 : b.x1;
  const ay = input.alt ? (b.y0 + b.y1) / 2 : sy > 0 ? b.y0 : b.y1;
  const hx = sx > 0 ? b.x1 : b.x0;
  const hy = sy > 0 ? b.y1 : b.y0;
  let kx = hx !== ax ? (input.current[0] - ax) / (hx - ax) : 1;
  let ky = hy !== ay ? (input.current[1] - ay) / (hy - ay) : 1;
  if (input.shift) {
    const k = Math.abs(kx) > Math.abs(ky) ? kx : ky;
    kx = k;
    ky = k;
  }
  return lists.map((pts) =>
    pts.map((v, i) => (i % 2 === 0 ? ax + (v - ax) * kx : ay + (v - ay) * ky)),
  );
}

function vertexHandles(
  lists: readonly (readonly number[])[],
  closed: boolean,
  insert: boolean,
  pixel: number,
): EditHandle[] {
  const out: EditHandle[] = [];
  lists.forEach((pts, ri) => {
    const n = pts.length / 2;
    for (let i = 0; i < n; i++)
      out.push({
        id: `v:${ri}:${i}`,
        kind: 'vertex',
        point: [pts[i * 2] as number, pts[i * 2 + 1] as number],
        cursor: 'move',
      });
    if (!insert) return;
    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % n;
      const ax = pts[i * 2] as number;
      const ay = pts[i * 2 + 1] as number;
      const bx = pts[j * 2] as number;
      const by = pts[j * 2 + 1] as number;
      // Only offer a midpoint when the segment is long enough on screen to grab it.
      if (Math.hypot(bx - ax, by - ay) < 24 * pixel) continue;
      out.push({
        id: `m:${ri}:${i}`,
        kind: 'insert',
        point: [(ax + bx) / 2, (ay + by) / 2],
        cursor: 'copy',
      });
    }
  });
  return out;
}

function dragVertexLists(lists: readonly (readonly number[])[], input: DragInput): number[][] {
  const [kind, ris, is] = input.handle.id.split(':');
  const ri = Number(ris);
  const i = Number(is);
  return lists.map((pts, r) => {
    if (r !== ri) return pts.slice();
    const out = pts.slice();
    if (kind === 'v') {
      out[i * 2] = input.current[0];
      out[i * 2 + 1] = input.current[1];
    } else out.splice((i + 1) * 2, 0, input.current[0], input.current[1]);
    return out;
  });
}

function removeVertex(
  lists: readonly (readonly number[])[],
  handle: EditHandle,
  min: number,
): number[][] | null {
  const [kind, ris, is] = handle.id.split(':');
  if (kind !== 'v') return null;
  const ri = Number(ris);
  const i = Number(is);
  const ring = lists[ri];
  if (!ring || ring.length / 2 <= min) return null;
  return lists.map((pts, r) => (r === ri ? pts.filter((_, k) => k >> 1 !== i) : pts.slice()));
}

export const polygonRule: EditRule<PolygonShape> = {
  handles: (s, ctx) => [...vertexHandles(s.rings, true, true, ctx.pixel), ...scaleHandles(s.rings)],
  drag: (s, input) => ({
    ...s,
    rings: input.handle.id.startsWith('s:')
      ? scaleLists(s.rings, input)
      : dragVertexLists(s.rings, input),
  }),
  translate: (s, dx, dy) => ({ ...s, rings: s.rings.map((r) => moveFlat(r, dx, dy)) }),
  remove: (s, h) => {
    const rings = removeVertex(s.rings, h, 3);
    return rings && { ...s, rings };
  },
  frame: (s) => boundsFrame(s.rings),
};

export const polylineRule: EditRule<PolylineShape> = {
  handles: (s, ctx) => [
    ...vertexHandles([s.points], false, true, ctx.pixel),
    ...scaleHandles([s.points]),
  ],
  drag: (s, input) => ({
    ...s,
    points: (input.handle.id.startsWith('s:')
      ? scaleLists([s.points], input)
      : dragVertexLists([s.points], input)
    )[0] as number[],
  }),
  translate: (s, dx, dy) => ({ ...s, points: moveFlat(s.points, dx, dy) }),
  remove: (s, h) => {
    const r = removeVertex([s.points], h, 2);
    return r && { ...s, points: r[0] as number[] };
  },
  frame: (s) => boundsFrame([s.points]),
};

/** COCO visibility of keypoint `i` (2 = visible when not given). */
const vis = (s: KeypointsShape, i: number) => s.visibility?.[i] ?? 2;

/**
 * Keypoints keep their count (skeleton edges index them), so "remove" (Alt+click or
 * double-click on a point) cycles its COCO visibility instead: visible → occluded → not
 * labeled → visible. Occluded points get a faded handle, unlabeled ones a hollow one.
 */
export const keypointsRule: EditRule<KeypointsShape> = {
  handles: (s, ctx) => [
    ...vertexHandles([s.points], false, false, ctx.pixel).map((h, i) => {
      const v = vis(s, i);
      return v === 2 ? h : { ...h, look: v === 1 ? ('faded' as const) : ('hollow' as const) };
    }),
    ...scaleHandles([s.points]),
  ],
  remove: (s, h) => {
    const m = /^v:0:(\d+)$/.exec(h.id);
    if (!m) return null;
    const i = Number(m[1]);
    const n = s.points.length / 2;
    const visibility = Array.from({ length: n }, (_, k) => vis(s, k));
    visibility[i] = ((visibility[i] as number) + 2) % 3; // 2 → 1 → 0 → 2
    return { ...s, visibility };
  },
  drag: (s, input) => ({
    ...s,
    points: (input.handle.id.startsWith('s:')
      ? scaleLists([s.points], input)
      : dragVertexLists([s.points], input)
    )[0] as number[],
  }),
  translate: (s, dx, dy) => ({ ...s, points: moveFlat(s.points, dx, dy) }),
  frame: (s) => boundsFrame([s.points]),
};

// ---------- masks ----------

/**
 * Mask objects move by `offset` (whole px, so the preview matches the pixels exactly).
 * The data is untouched: bake it in on `'end'` with `MaskData.translate` if you want.
 */
export const maskRule: EditRule<MaskShape> = {
  handles: () => [],
  drag: (s) => s,
  translate: (s, dx, dy) => ({
    ...s,
    offset: [Math.round((s.offset?.[0] ?? 0) + dx), Math.round((s.offset?.[1] ?? 0) + dy)],
  }),
};

export const builtinRules: Record<string, EditRule> = {
  bbox: bboxRule,
  ellipse: ellipseRule,
  polygon: polygonRule,
  polyline: polylineRule,
  keypoints: keypointsRule,
  mask: maskRule,
};
