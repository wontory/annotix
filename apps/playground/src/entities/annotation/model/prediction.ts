import type { Annotation } from '@annotix/core';

/** What the playground keeps in `data` for a model prediction (annotix never reads it). */
export interface PredictionData {
  prediction: true;
  /** Confidence, 0–1. */
  score: number;
}

const isPredictionData = (data: unknown): data is PredictionData =>
  typeof data === 'object' && data !== null && 'prediction' in data && data.prediction === true;

export const isPrediction = (annotation: Annotation): boolean => isPredictionData(annotation.data);

export const predictionScore = (annotation: Annotation): number | undefined =>
  isPredictionData(annotation.data) ? annotation.data.score : undefined;
