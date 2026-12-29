import type { Annotation } from '@annotix/core';

/** What the playground keeps in `data` for a model prediction (Annotix never reads it). */
export interface PredictionData {
  prediction: true;
  /** Confidence, 0–1. */
  score: number;
}

const isPredictionData = (data: unknown): data is PredictionData =>
  typeof data === 'object' && data !== null && 'prediction' in data && data.prediction === true;

export function isPrediction(annotation: Annotation): boolean {
  return isPredictionData(annotation.data);
}

export function predictionScore(annotation: Annotation): number | undefined {
  return isPredictionData(annotation.data) ? annotation.data.score : undefined;
}
