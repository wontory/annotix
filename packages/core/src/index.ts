export { bitmapToPolygons, maskToPolygons } from './mask/contour';
export type { BitmapToPolygonsOptions, MaskToPolygonsOptions } from './mask/contour';
export { AnnotixError, isAnnotixError } from './errors';
export type { AnnotixErrorCode } from './errors';
export { Emitter } from './utils/emitter';
export type { EventMap } from './utils/emitter';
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
} from './shape/geometry';
export { convexHull, maskOutlinePoints, minAreaRect } from './shape/hull';
export { imageFilterMatrix, isIdentityFilter } from './view/image-filter';
export type { ColorMatrix, ImageFilter } from './view/image-filter';
export { downsampleTile, MaskData } from './mask/mask';
export type {
  MaskDataOptions,
  MaskMemoryStats,
  MaskPatch,
  MaskRecorder,
  TileDirty,
} from './mask/mask';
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
export {
  containsRect,
  emptyRect,
  expandRect,
  intersects,
  rectFromPoints,
  scaleRectAroundCenter,
  unionRect,
} from './utils/rect';
export { rleDecode, rleEncode, rleValueAt, runEnd, wordView } from './mask/rle';
export { clipShapeToRect, shapeBounds, shapeInsideRect, translateShape } from './shape/shape-ops';
export { SpatialIndex } from './index/spatial-index';
export {
  imageToScreen,
  screenToImage,
  transformFromSamples,
  transformsEqual,
  visibleImageBounds,
} from './view/transform';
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
export type { ViewportAdapter, ViewportAttachContext } from './view/viewport';
