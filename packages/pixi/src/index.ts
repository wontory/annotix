export { AnnotationLayer, type LayerStats } from './annotation-layer';
export type {
  AnyDecoratorSpec,
  DecoratorAnchor,
  DecoratorContext,
  DecoratorSpec,
  HtmlDecoratorSpec,
  PixiDecoratorSpec,
} from './decorator-layer';
export {
  Annotix,
  type AnnotixChange,
  type AnnotixEvents,
  type AnnotixOptions,
  type AnnotixPointerEvent,
  type AnnotixStats,
  createAnnotix,
  type HitTestOptions,
  type MaskHandle,
} from './engine';
export { GuideLayer, type GuideLine, type GuideOptions } from './guides';
export {
  createImageViewport,
  type ImageViewport,
  type ImageViewportOptions,
} from './image-viewport';
export { type TextLabelOptions, textLabel } from './labels';
export { MaskLayer, type MaskStyle } from './mask-layer';
export {
  buildDot,
  builtinShapes,
  type DrawContext,
  drawPath,
  fillAndStroke,
  type ShapeRenderer,
} from './shapes';
export {
  type AnnotationState,
  defaultStyle,
  type ResolvedStyle,
  resolveStyle,
  type Style,
  type StyleFunction,
} from './style';
export { type MeshArrays, MeshBuilder, packColor } from './mesh-builder';
export {
  type ClassStyleOptions,
  classStyle,
  type CompareStyleOptions,
  compareStyle,
  type GhostStyleOptions,
  ghostStyle,
} from './presets';
