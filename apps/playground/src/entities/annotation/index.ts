export { createMasks, generateAnnotations, type MaskStore } from './lib/sample-data';
export { CLASSES, classColor, className } from './model/classes';
export { useClassCounts, useOutsideImage } from './model/hooks';
export { isLocked, toggleLock, unlocked } from './model/lock';
export { isPrediction, type PredictionData, predictionScore } from './model/prediction';
export {
  area,
  type CardActions,
  imageLabel,
  infoTag,
  LABEL_FONTS,
  LABEL_TEXT,
  maskLookup,
  selectionCard,
} from './ui/decorators';
