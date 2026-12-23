export { bitmapToPolygons, maskToPolygons } from './contour';
export type { BitmapToPolygonsOptions, MaskToPolygonsOptions } from './contour';
export { AnnotixError, isAnnotixError } from './errors';
export type { AnnotixErrorCode } from './errors';
export { Emitter } from './emitter';
export type { EventMap } from './emitter';
export {
  bboxBounds,
  bboxCorners,
  dashLine,
  distanceToPolylineSq,
  distanceToSegmentSq,
  ellipseBounds,
  hitBBox,
  hitEllipse,
  hitKeypoints,
  hitPolygon,
  hitPolyline,
  keypointsBounds,
  pointInRings,
  polygonBounds,
  polylineBounds,
  simplifyFlat,
} from './geometry';
export { convexHull, maskOutlinePoints, minAreaRect } from './hull';
export { imageFilterMatrix, isIdentityFilter } from './image-filter';
export type { ColorMatrix, ImageFilter } from './image-filter';
export { downsampleTile, MaskData } from './mask';
export type { MaskDataOptions, MaskMemoryStats, MaskPatch, MaskRecorder, TileDirty } from './mask';
export { ellipseRing, shapeArea, shapeLength, shapeToRings } from './measure';
export {
  pointInPolygon,
  polygonArea,
  polygonDifference,
  polygonIntersection,
  polygonNeedsResolve,
  polygonRowSpans,
  polygonUnion,
  resolvePolygon,
  ringSelfIntersects,
  windingNumber,
} from './polygon';
export type { Rings } from './polygon';
export {
  containsRect,
  emptyRect,
  expandRect,
  intersects,
  rectFromPoints,
  scaleRectAroundCenter,
  unionRect,
} from './rect';
export { rleDecode, rleEncode, rleValueAt, runEnd, wordView } from './rle';
export { clipShapeToRect, shapeBounds, shapeInsideRect, translateShape } from './shape-ops';
export { SpatialIndex } from './spatial-index';
export {
  imageToScreen,
  screenToImage,
  transformFromSamples,
  transformsEqual,
  visibleImageBounds,
} from './transform';
export { isBuiltinShape, isShapeType } from './types';
export type {
  Annotation,
  BBoxShape,
  BuiltinShape,
  CustomShape,
  EllipseShape,
  KeypointsShape,
  MaskShape,
  Point,
  PolygonShape,
  PolylineShape,
  Rect,
  Shape,
  Size,
  ViewTransform,
} from './types';
export type { ViewportAdapter, ViewportAttachContext } from './viewport';
