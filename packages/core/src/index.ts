export { AnnotixError, isAnnotixError } from './errors';
export type { AnnotixErrorCode } from './errors';
export { SpatialIndex } from './index/spatial-index';
export { bitmapToPolygons, maskToPolygons } from './mask/contour';
export type { BitmapToPolygonsOptions, MaskToPolygonsOptions } from './mask/contour';
export { downsampleTile, MaskData } from './mask/mask';
export type {
  MaskDataOptions,
  MaskMemoryStats,
  MaskPatch,
  MaskRecorder,
  TileDirty,
} from './mask/mask';
export { rleDecode, rleEncode, rleValueAt } from './mask/rle';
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
  polygonBounds,
  polylineBounds,
  simplifyFlat,
} from './shape/geometry';
export { convexHull, maskOutlinePoints, minAreaRect } from './shape/hull';
export { ellipseRing, shapeArea, shapeLength, shapeToRings } from './shape/measure';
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
} from './shape/polygon';
export type { Rings } from './shape/polygon';
export { clipShapeToRect, shapeBounds, shapeInsideRect, translateShape } from './shape/shape-ops';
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
export { Emitter } from './utils/emitter';
export type { EventMap } from './utils/emitter';
export {
  containsRect,
  emptyRect,
  expandRect,
  intersects,
  rectFromPoints,
  scaleRectAroundCenter,
  unionRect,
} from './utils/rect';
export { imageFilterMatrix, isIdentityFilter } from './view/image-filter';
export type { ColorMatrix, ImageFilter } from './view/image-filter';
export {
  imageToScreen,
  screenToImage,
  transformFromSamples,
  transformsEqual,
  visibleImageBounds,
} from './view/transform';
export type { ViewportAdapter, ViewportAttachContext } from './view/viewport';
