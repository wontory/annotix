/** The canvas's 2D context. `getContext` only returns null when the browser has run out of them. */
export function context2d(
  canvas: HTMLCanvasElement,
  settings?: CanvasRenderingContext2DSettings,
): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', settings);
  if (!ctx) throw new Error('No 2D canvas context available.');
  return ctx;
}
