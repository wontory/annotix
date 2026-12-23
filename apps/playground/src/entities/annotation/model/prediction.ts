import type { Annotation } from '@annotix/core';

/** What the playground keeps in `data` for a model prediction (annotix never reads it). */
export interface PredictionData {
  prediction: true;
  /** Confidence, 0–1. */
  score: number;
}

export const isPrediction = (a: Annotation): boolean =>
  (a.data as PredictionData | undefined)?.prediction === true;

export const predictionScore = (a: Annotation): number | undefined =>
  isPrediction(a) ? (a.data as PredictionData).score : undefined;
