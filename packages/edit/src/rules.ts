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
  readonly id: string;
  /** Built-in kinds get a built-in look; anything else is drawn by your `drawHandle`. */
  readonly kind: 'resize' | 'rotate' | 'vertex' | 'insert' | (string & {});
  /** Image px. */
  readonly point: Point;
  /** CSS cursor while hovering it. */
  readonly cursor?: string;
  /**
   * Built-in vertex look variants: `'faded'` (half-transparent, e.g. an occluded keypoint) or
   * `'hollow'` (outline only, e.g. a keypoint not labeled). Default solid.
   */
  readonly look?: 'faded' | 'hollow';
}

export interface DragInput {
  readonly handle: EditHandle;
  /** Pointer position (image px) when the drag started. */
  readonly start: Point;
  /** Current pointer position (image px). */
  readonly current: Point;
  /** Keep aspect ratio / snap angles. */
  readonly shift: boolean;
  /** Resize from the center. */
  readonly alt: boolean;
  /** Image px per screen px. */
  readonly pixel: number;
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
  /** Deletes a handle (Alt+click or double-click), e.g. a vertex. Returns undefined to refuse. */
  remove?(shape: S, handle: EditHandle): S | undefined;
  /** Outline drawn while editing (image px, closed). Default none. */
  frame?(shape: S): Point[];
}

// ---------- oriented boxes (bbox, ellipse) ----------

interface Frame {
  cx: number;
  cy: number;
  hw: number;
  hh: number;
  rotation: number;
}

const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];

function resizeCursor(sx: number, sy: number, rotation: number): string {
  // Direction of the handle from the center, rotated, mapped to the nearest of 4 cursors.
  const a = Math.atan2(sy, sx) + rotation;
  const index = Math.round((a / Math.PI) * 4) % 4;
  return RESIZE_CURSORS[(index + 4) % 4] ?? 'move';
}

function toWorld(frame: Frame, lx: number, ly: number): Point {
  const cos = Math.cos(frame.rotation);
  const sin = Math.sin(frame.rotation);
  return [frame.cx + lx * cos - ly * sin, frame.cy + lx * sin + ly * cos];
}

function toLocal(frame: Frame, point: Point): [number, number] {
  const cos = Math.cos(frame.rotation);
  const sin = Math.sin(frame.rotation);
  const dx = point[0] - frame.cx;
  const dy = point[1] - frame.cy;
  return [dx * cos + dy * sin, -dx * sin + dy * cos];
}

function frameHandles(frame: Frame, pixel: number, rotatable: boolean): EditHandle[] {
  const out: EditHandle[] = [];
  for (const sy of [-1, 0, 1]) {
    for (const sx of [-1, 0, 1]) {
      if (sx === 0 && sy === 0) continue;
      out.push({
        id: `${sx},${sy}`,
        kind: 'resize',
        point: toWorld(frame, sx * frame.hw, sy * frame.hh),
        cursor: resizeCursor(sx, sy, frame.rotation),
      });
    }
  }
  if (rotatable)
    out.push({
      id: 'rotate',
      kind: 'rotate',
      point: toWorld(frame, 0, -frame.hh - 28 * pixel),
      cursor: 'grab',
    });
  return out;
}

function dragFrame(frame: Frame, input: DragInput): Frame {
  const { handle } = input;
  if (handle.id === 'rotate') {
    let rotation =
      Math.atan2(input.current[1] - frame.cy, input.current[0] - frame.cx) + Math.PI / 2;
    if (input.shift) rotation = Math.round(rotation / (Math.PI / 12)) * (Math.PI / 12);
    return { ...frame, rotation };
  }
  const [sx = 0, sy = 0] = handle.id.split(',').map(Number);
  const [px, py] = toLocal(frame, input.current);
  // Each axis: from the anchor (opposite side, or the center with Alt) to the pointer.
  const axis = (side: number, pointer: number, half: number): [number, number] => {
    if (!side) return [0, half];
    if (input.alt) return [0, Math.abs(pointer)];
    const anchor = -side * half;
    return [(anchor + pointer) / 2, Math.abs(pointer - anchor) / 2];
  };
  let [lx, hw] = axis(sx, px, frame.hw);
  let [ly, hh] = axis(sy, py, frame.hh);
  if (input.shift && frame.hw > 0 && frame.hh > 0) {
    // Uniform scale by the dominant axis (edge handles scale the other axis around the center).
    const k =
      sx && sy ? Math.max(hw / frame.hw, hh / frame.hh) : sx ? hw / frame.hw : hh / frame.hh;
    hw = frame.hw * k;
    hh = frame.hh * k;
    // Keep the anchor (opposite side) fixed: center = anchor + s * newHalf.
    if (sx && !input.alt) lx = sx * (hw - frame.hw);
    if (sy && !input.alt) ly = sy * (hh - frame.hh);
    if (!sx) lx = 0;
    if (!sy) ly = 0;
  }
  const [cx, cy] = toWorld(frame, lx, ly);
  return { cx, cy, hw, hh, rotation: frame.rotation };
}

const bboxFrame = (shape: BBoxShape): Frame => ({
  cx: shape.x + shape.width / 2,
  cy: shape.y + shape.height / 2,
  hw: shape.width / 2,
  hh: shape.height / 2,
  rotation: shape.rotation ?? 0,
});

const fromBBoxFrame = (shape: BBoxShape, frame: Frame): BBoxShape => ({
  ...shape,
  x: frame.cx - frame.hw,
  y: frame.cy - frame.hh,
  width: frame.hw * 2,
  height: frame.hh * 2,
  ...(frame.rotation || shape.rotation !== undefined ? { rotation: frame.rotation } : {}),
});

const frameOutline = (frame: Frame): Point[] => [
  toWorld(frame, -frame.hw, -frame.hh),
  toWorld(frame, frame.hw, -frame.hh),
  toWorld(frame, frame.hw, frame.hh),
  toWorld(frame, -frame.hw, frame.hh),
];

export const bboxRule: EditRule<BBoxShape> = {
  handles: (shape, ctx) => frameHandles(bboxFrame(shape), ctx.pixel, true),
  drag: (shape, input) => fromBBoxFrame(shape, dragFrame(bboxFrame(shape), input)),
  translate: (shape, dx, dy) => ({ ...shape, x: shape.x + dx, y: shape.y + dy }),
};

const ellipseFrame = (shape: EllipseShape): Frame => ({
  cx: shape.cx,
  cy: shape.cy,
  hw: shape.rx,
  hh: shape.ry,
  rotation: shape.rotation ?? 0,
});

export const ellipseRule: EditRule<EllipseShape> = {
  handles: (shape, ctx) => frameHandles(ellipseFrame(shape), ctx.pixel, true),
  drag: (shape, input) => {
    const frame = dragFrame(ellipseFrame(shape), input);
    return {
      ...shape,
      cx: frame.cx,
      cy: frame.cy,
      rx: frame.hw,
      ry: frame.hh,
      ...(frame.rotation || shape.rotation !== undefined ? { rotation: frame.rotation } : {}),
    };
  },
  translate: (shape, dx, dy) => ({ ...shape, cx: shape.cx + dx, cy: shape.cy + dy }),
  frame: (shape) => frameOutline(ellipseFrame(shape)),
};

// ---------- point lists (polygon, polyline, keypoints) ----------

const moveFlat = (points: readonly number[], dx: number, dy: number) =>
  points.map((value, i) => (i % 2 === 0 ? value + dx : value + dy));

interface FlatBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function flatBounds(lists: readonly (readonly number[])[]): FlatBounds {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const points of lists) {
    for (let i = 0; i + 1 < points.length; i += 2) {
      const x = points[i] ?? 0;
      const y = points[i + 1] ?? 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return { x0, y0, x1, y1 };
}

/** Axis-aligned frame through the scale handles. */
function boundsFrame(lists: readonly (readonly number[])[]): Point[] {
  const bounds = flatBounds(lists);
  return [
    [bounds.x0, bounds.y0],
    [bounds.x1, bounds.y0],
    [bounds.x1, bounds.y1],
    [bounds.x0, bounds.y1],
  ];
}

/** Corner handles that scale every point relative to the opposite corner (Alt: the center). */
function scaleHandles(lists: readonly (readonly number[])[]): EditHandle[] {
  const bounds = flatBounds(lists);
  if (!(bounds.x1 > bounds.x0) && !(bounds.y1 > bounds.y0)) return [];
  return [
    { id: 's:-1,-1', kind: 'resize', point: [bounds.x0, bounds.y0], cursor: 'nwse-resize' },
    { id: 's:1,-1', kind: 'resize', point: [bounds.x1, bounds.y0], cursor: 'nesw-resize' },
    { id: 's:1,1', kind: 'resize', point: [bounds.x1, bounds.y1], cursor: 'nwse-resize' },
    { id: 's:-1,1', kind: 'resize', point: [bounds.x0, bounds.y1], cursor: 'nesw-resize' },
  ];
}

function scaleLists<T extends readonly (readonly number[])[]>(
  lists: T,
  input: DragInput,
): number[][] {
  const bounds = flatBounds(lists);
  const [sx = 0, sy = 0] = input.handle.id.slice(2).split(',').map(Number);
  const ax = input.alt ? (bounds.x0 + bounds.x1) / 2 : sx > 0 ? bounds.x0 : bounds.x1;
  const ay = input.alt ? (bounds.y0 + bounds.y1) / 2 : sy > 0 ? bounds.y0 : bounds.y1;
  const hx = sx > 0 ? bounds.x1 : bounds.x0;
  const hy = sy > 0 ? bounds.y1 : bounds.y0;
  let kx = hx !== ax ? (input.current[0] - ax) / (hx - ax) : 1;
  let ky = hy !== ay ? (input.current[1] - ay) / (hy - ay) : 1;
  if (input.shift) {
    const k = Math.abs(kx) > Math.abs(ky) ? kx : ky;
    kx = k;
    ky = k;
  }
  return lists.map((points) =>
    points.map((value, i) => (i % 2 === 0 ? ax + (value - ax) * kx : ay + (value - ay) * ky)),
  );
}

function vertexHandles(
  lists: readonly (readonly number[])[],
  closed: boolean,
  insert: boolean,
  pixel: number,
): EditHandle[] {
  const out: EditHandle[] = [];
  lists.forEach((points, ringIndex) => {
    const count = points.length / 2;
    for (let i = 0; i < count; i++)
      out.push({
        id: `v:${ringIndex}:${i}`,
        kind: 'vertex',
        point: [points[i * 2] ?? 0, points[i * 2 + 1] ?? 0],
        cursor: 'move',
      });
    if (!insert) return;
    const segmentCount = closed ? count : count - 1;
    for (let i = 0; i < segmentCount; i++) {
      const j = (i + 1) % count;
      const ax = points[i * 2] ?? 0;
      const ay = points[i * 2 + 1] ?? 0;
      const bx = points[j * 2] ?? 0;
      const by = points[j * 2 + 1] ?? 0;
      // Only offer a midpoint when the segment is long enough on screen to grab it.
      if (Math.hypot(bx - ax, by - ay) < 24 * pixel) continue;
      out.push({
        id: `m:${ringIndex}:${i}`,
        kind: 'insert',
        point: [(ax + bx) / 2, (ay + by) / 2],
        cursor: 'copy',
      });
    }
  });
  return out;
}

function dragVertexLists(lists: readonly (readonly number[])[], input: DragInput): number[][] {
  const [kind, ringPart, pointPart] = input.handle.id.split(':');
  const ringIndex = Number(ringPart);
  const i = Number(pointPart);
  return lists.map((points, index) => {
    if (index !== ringIndex) return points.slice();
    const out = points.slice();
    if (kind === 'v') {
      out[i * 2] = input.current[0];
      out[i * 2 + 1] = input.current[1];
    } else {
      out.splice((i + 1) * 2, 0, input.current[0], input.current[1]);
    }
    return out;
  });
}

/** Moves the dragged handle: a scale corner moves every point, any other one its vertex. */
const dragLists = (lists: readonly (readonly number[])[], input: DragInput): number[][] =>
  input.handle.id.startsWith('s:') ? scaleLists(lists, input) : dragVertexLists(lists, input);

const dragPoints = (points: readonly number[], input: DragInput): number[] =>
  dragLists([points], input)[0] ?? [];

function removeVertex(
  lists: readonly (readonly number[])[],
  handle: EditHandle,
  min: number,
): number[][] | undefined {
  const [kind, ringPart, pointPart] = handle.id.split(':');
  if (kind !== 'v') return undefined;
  const ringIndex = Number(ringPart);
  const i = Number(pointPart);
  const ring = lists[ringIndex];
  if (!ring || ring.length / 2 <= min) return undefined;
  return lists.map((points, index) =>
    index === ringIndex ? points.filter((_, k) => k >> 1 !== i) : points.slice(),
  );
}

export const polygonRule: EditRule<PolygonShape> = {
  handles: (shape, ctx) => [
    ...vertexHandles(shape.rings, true, true, ctx.pixel),
    ...scaleHandles(shape.rings),
  ],
  drag: (shape, input) => ({
    ...shape,
    rings: dragLists(shape.rings, input),
  }),
  translate: (shape, dx, dy) => ({
    ...shape,
    rings: shape.rings.map((ring) => moveFlat(ring, dx, dy)),
  }),
  remove: (shape, handle) => {
    const rings = removeVertex(shape.rings, handle, 3);
    return rings && { ...shape, rings };
  },
  frame: (shape) => boundsFrame(shape.rings),
};

export const polylineRule: EditRule<PolylineShape> = {
  handles: (shape, ctx) => [
    ...vertexHandles([shape.points], false, true, ctx.pixel),
    ...scaleHandles([shape.points]),
  ],
  drag: (shape, input) => ({
    ...shape,
    points: dragPoints(shape.points, input),
  }),
  translate: (shape, dx, dy) => ({ ...shape, points: moveFlat(shape.points, dx, dy) }),
  remove: (shape, handle) => {
    const rest = removeVertex([shape.points], handle, 2);
    return rest && { ...shape, points: rest[0] ?? [] };
  },
  frame: (shape) => boundsFrame([shape.points]),
};

/** COCO visibility of keypoint `i` (2 = visible when not given). */
const visibilityAt = (shape: KeypointsShape, i: number) => shape.visibility?.[i] ?? 2;

/**
 * Keypoints keep their count (skeleton edges index them), so "remove" (Alt+click or
 * double-click on a point) cycles its COCO visibility instead: visible → occluded → not
 * labeled → visible. Occluded points get a faded handle, unlabeled ones a hollow one.
 */
export const keypointsRule: EditRule<KeypointsShape> = {
  handles: (shape, ctx) => [
    ...vertexHandles([shape.points], false, false, ctx.pixel).map((handle, i) => {
      const visibility = visibilityAt(shape, i);
      return visibility === 2
        ? handle
        : { ...handle, look: visibility === 1 ? ('faded' as const) : ('hollow' as const) };
    }),
    ...scaleHandles([shape.points]),
  ],
  remove: (shape, handle) => {
    const match = /^v:0:(\d+)$/.exec(handle.id);
    if (!match) return undefined;
    const i = Number(match[1]);
    const count = shape.points.length / 2;
    const visibility = Array.from({ length: count }, (_, k) => visibilityAt(shape, k));
    visibility[i] = ((visibility[i] ?? 0) + 2) % 3; // 2 → 1 → 0 → 2
    return { ...shape, visibility };
  },
  drag: (shape, input) => ({
    ...shape,
    points: dragPoints(shape.points, input),
  }),
  translate: (shape, dx, dy) => ({ ...shape, points: moveFlat(shape.points, dx, dy) }),
  frame: (shape) => boundsFrame([shape.points]),
};

// ---------- masks ----------

/**
 * Mask objects move by `offset` (whole px, so the preview matches the pixels exactly).
 * The data is untouched: bake it in on `'end'` with `MaskData.translate` if you want.
 */
export const maskRule: EditRule<MaskShape> = {
  handles: () => [],
  drag: (shape) => shape,
  translate: (shape, dx, dy) => ({
    ...shape,
    offset: [Math.round((shape.offset?.[0] ?? 0) + dx), Math.round((shape.offset?.[1] ?? 0) + dy)],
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
