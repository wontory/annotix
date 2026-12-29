/** A point in image pixel space. (0,0) is the top-left corner of the top-left pixel. */
export type Point = readonly [x: number, y: number];

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * Image → screen transform. A point `(px, py)` in image pixels maps to
 * `rotate((px, flipped ? -py : py) * scale, rotation) + (x, y)` in CSS pixels of the viewport element.
 * Any mirrored view (e.g. a horizontal flip) is a rotation plus `flipped`.
 */
export interface ViewTransform {
  readonly x: number;
  readonly y: number;
  /** Screen CSS pixels per image pixel. */
  readonly scale: number;
  /** Radians, clockwise. */
  readonly rotation: number;
  /** Mirrored: the image y axis is reversed before rotating. */
  readonly flipped?: boolean;
}

export interface BBoxShape {
  readonly type: 'bbox';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Radians around the box center. */
  readonly rotation?: number;
}

export interface EllipseShape {
  readonly type: 'ellipse';
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  /** Radians around the center. */
  readonly rotation?: number;
}

export interface PolygonShape {
  readonly type: 'polygon';
  /** First ring is the outer boundary, the rest are holes. Each ring is a flat [x0, y0, x1, y1, ...] array. */
  readonly rings: readonly (readonly number[])[];
}

export interface PolylineShape {
  readonly type: 'polyline';
  /** Flat [x0, y0, x1, y1, ...]. */
  readonly points: readonly number[];
}

export interface KeypointsShape {
  readonly type: 'keypoints';
  /** Flat [x0, y0, x1, y1, ...]. */
  readonly points: readonly number[];
  /** COCO-style per point: 0 = not labeled, 1 = labeled but occluded, 2 = visible. Default 2. */
  readonly visibility?: readonly number[];
  /** Pairs of point indices to connect. */
  readonly edges?: readonly (readonly [number, number])[];
}

/**
 * A pixel mask as an annotation: selectable, hit-testable and decoratable like any shape.
 * Pixels live in the `MaskData` registered under `maskId` (`engine.addMask`).
 */
export interface MaskShape {
  readonly type: 'mask';
  readonly maskId: string;
  /**
   * Draw (and hit-test) the pixels shifted by this many image px, without touching the data.
   * Handy while dragging; bake it in with `MaskData.translate` when the move is done.
   */
  readonly offset?: readonly [number, number];
}

export type BuiltinShape =
  | BBoxShape
  | EllipseShape
  | PolygonShape
  | PolylineShape
  | KeypointsShape
  | MaskShape;

/** A shape of your own. Custom shape types are registered on the renderer. */
export interface CustomShape {
  readonly type: string;
  readonly [key: string]: unknown;
}

/** Any shape, built-in or custom. */
export type Shape = BuiltinShape | CustomShape;

/**
 * Narrows a shape to the built-in ones, so that `switch (shape.type)` knows the fields of each.
 * (On `Shape` itself it cannot: a custom shape's `type` may be any string.)
 */
export function isBuiltinShape(shape: Shape): shape is BuiltinShape {
  // A switch rather than a Set: this runs for every shape on load.
  switch (shape.type) {
    case 'bbox':
    case 'ellipse':
    case 'polygon':
    case 'polyline':
    case 'keypoints':
    case 'mask':
      return true;
    default:
      return false;
  }
}

/** Narrows a shape to one built-in type: `if (isShapeType(shape, 'mask')) shape.maskId`. */
export function isShapeType<T extends BuiltinShape['type']>(
  shape: Shape,
  type: T,
): shape is Extract<BuiltinShape, { type: T }> {
  return shape.type === type;
}

export interface Annotation<S extends Shape = Shape> {
  readonly id: string;
  readonly shape: S;
  /** Used by style functions, e.g. to pick a class color. */
  readonly classId?: string;
  /**
   * Stacking order: higher draws on top and wins hit tests. Default 0; equal values keep
   * insertion order. Use few distinct values (front/back), each one is a draw layer.
   */
  readonly zIndex?: number;
  /** Free-form user data. Annotix never reads it. */
  readonly data?: unknown;
}
