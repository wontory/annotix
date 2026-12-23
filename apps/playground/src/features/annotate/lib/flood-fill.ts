/**
 * Scanline flood fill over RGBA pixels: 4-connected pixels whose every channel is within
 * `tol` of the seed color. Returns one byte per pixel (1 = in the region).
 */
export function floodFill(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  tolerance: number,
): Uint8Array {
  const out = new Uint8Array(w * h);
  const s = (y0 * w + x0) * 4;
  const r0 = rgba[s] ?? 0;
  const g0 = rgba[s + 1] ?? 0;
  const b0 = rgba[s + 2] ?? 0;
  const near = (i: number) => {
    const p = i * 4;
    return (
      Math.abs((rgba[p] ?? 0) - r0) <= tolerance &&
      Math.abs((rgba[p + 1] ?? 0) - g0) <= tolerance &&
      Math.abs((rgba[p + 2] ?? 0) - b0) <= tolerance
    );
  };
  const stack: number[] = [x0, y0];
  for (;;) {
    const y = stack.pop();
    let x = stack.pop();
    if (x === undefined || y === undefined) break;
    let i = y * w + x;
    if (out[i]) continue;
    // Walk left to the start of the span, then fill rightwards, queueing rows above and below.
    while (x > 0 && !out[i - 1] && near(i - 1)) {
      x--;
      i--;
    }
    let up = false;
    let down = false;
    while (x < w && !out[i] && near(i)) {
      out[i] = 1;
      if (y > 0) {
        const n = near(i - w) && !out[i - w];
        if (n && !up) stack.push(x, y - 1);
        up = n;
      }
      if (y < h - 1) {
        const n = near(i + w) && !out[i + w];
        if (n && !down) stack.push(x, y + 1);
        down = n;
      }
      x++;
      i++;
    }
  }
  return out;
}
