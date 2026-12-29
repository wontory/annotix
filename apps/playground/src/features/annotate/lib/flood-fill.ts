/**
 * Scanline flood fill over RGBA pixels: 4-connected pixels whose every channel is within
 * `tolerance` of the seed color. Returns one byte per pixel (1 = in the region).
 */
export function floodFill(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  tolerance: number,
): Uint8Array {
  const out = new Uint8Array(width * height);
  const start = (y0 * width + x0) * 4;
  const r0 = rgba[start] ?? 0;
  const g0 = rgba[start + 1] ?? 0;
  const b0 = rgba[start + 2] ?? 0;
  const near = (i: number) => {
    const pixel = i * 4;
    return (
      Math.abs((rgba[pixel] ?? 0) - r0) <= tolerance &&
      Math.abs((rgba[pixel + 1] ?? 0) - g0) <= tolerance &&
      Math.abs((rgba[pixel + 2] ?? 0) - b0) <= tolerance
    );
  };
  const stack: number[] = [x0, y0];
  for (;;) {
    const y = stack.pop();
    let x = stack.pop();
    if (x === undefined || y === undefined) break;
    let i = y * width + x;
    if (out[i]) continue;
    // Walk left to the start of the span, then fill rightwards, queueing rows above and below.
    while (x > 0 && !out[i - 1] && near(i - 1)) {
      x--;
      i--;
    }
    let up = false;
    let down = false;
    while (x < width && !out[i] && near(i)) {
      out[i] = 1;
      if (y > 0) {
        const fits = near(i - width) && !out[i - width];
        if (fits && !up) stack.push(x, y - 1);
        up = fits;
      }
      if (y < height - 1) {
        const fits = near(i + width) && !out[i + width];
        if (fits && !down) stack.push(x, y + 1);
        down = fits;
      }
      x++;
      i++;
    }
  }
  return out;
}
