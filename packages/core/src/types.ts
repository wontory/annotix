/** A point in image pixel space. (0,0) is the top-left corner of the top-left pixel. */
export type Point = readonly [x: number, y: number];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/**
 * Image → screen transform. A point `(px, py)` in image pixels maps to
 * `rotate((px, flipped ? -py : py) * scale, rotation) + (x, y)` in CSS pixels of the viewport element.
 * Any mirrored view (e.g. a horizontal flip) is a rotation plus `flipped`.
 */
export interface ViewTransform {
  x: number;
  y: number;
  /** Screen CSS pixels per image pixel. */
  scale: number;
  /** Radians, clockwise. */
  rotation: number;
  /** Mirrored: the image y axis is reversed before rotating. */
  flipped?: boolean;
}

export interface BBoxShape {
  type: 'bbox';
  x: number;
  y: number;
  width: number;
  height: number;
  /** Radians around the box center. */
  rotation?: number;
}

export interface EllipseShape {
  type: 'ellipse';
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  /** Radians around the center. */
  rotation?: number;
}

export interface PolygonShape {
  type: 'polygon';
  /** First ring is the outer boundary, the rest are holes. Each ring is a flat [x0, y0, x1, y1, ...] array. */
  rings: readonly (readonly number[])[];
}

export interface PolylineShape {
  type: 'polyline';
  /** Flat [x0, y0, x1, y1, ...]. */
  points: readonly number[];
}

export interface KeypointsShape {
  type: 'keypoints';
  /** Flat [x0, y0, x1, y1, ...]. */
  points: readonly number[];
  /** COCO-style per point: 0 = not labeled, 1 = labeled but occluded, 2 = visible. Defaults to 2. */
  visibility?: readonly number[];
  /** Pairs of point indices to connect. */
  edges?: readonly (readonly [number, number])[];
}

/**
 * A pixel mask as an annotation: selectable, hit-testable and decoratable like any shape.
 * Pixels live in the `MaskData` registered under `maskId` (`engine.addMask`).
 */
export interface MaskShape {
  type: 'mask';
  maskId: string;
  /**
   * Draw (and hit-test) the pixels shifted by this many image px, without touching the data.
   * Handy while dragging; bake it in with `MaskData.translate` when the move is done.
   */
  offset?: readonly [number, number];
}

export type BuiltinShape =
  | BBoxShape
  | EllipseShape
  | PolygonShape
  | PolylineShape
  | KeypointsShape
  | MaskShape;

/** Any shape. Custom shape types are registered on the renderer. */
export interface CustomShape {
  type: string;
  [key: string]: unknown;
}

export type Shape = BuiltinShape | CustomShape;

export interface Annotation<S extends Shape = Shape> {
  id: string;
  shape: S;
  /** Used by style functions, e.g. to pick a class color. */
  classId?: string;
  /**
   * Stacking order: higher draws on top and wins hit tests. Default 0; equal values keep
   * insertion order. Use few distinct values (front/back), each one is a draw layer.
   */
  zIndex?: number;
  /** Free-form user data. annotix never reads it. */
  data?: unknown;
}
