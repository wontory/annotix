/**
 * How the *image* is displayed (not the labels): the knobs annotators use to see faint
 * structures. Viewports apply it on the GPU; the source pixels are never touched.
 */
export interface ImageFilter {
  /** Multiplier, 1 = unchanged. */
  brightness?: number;
  /** Around mid-gray, 1 = unchanged. */
  contrast?: number;
  /** 0 = grayscale, 1 = unchanged. */
  saturation?: number;
  /** Display gamma, 1 = unchanged (>1 brightens shadows). */
  gamma?: number;
  invert?: boolean;
  /** Turn color channels off (e.g. look at one stain). Default all on. */
  channels?: { r?: boolean; g?: boolean; b?: boolean };
}

/** 4×5 row-major color matrix (offsets in 0–1), as used by SVG feColorMatrix and PixiJS. */
export type ColorMatrix = number[];

const IDENTITY: ColorMatrix = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];

/** `a` after `b` (apply b first). */
function multiply(a: ColorMatrix, b: ColorMatrix): ColorMatrix {
  const out = new Array<number>(20).fill(0);
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 5; column++) {
      let value = column === 4 ? (a[row * 5 + 4] ?? 0) : 0;
      for (let k = 0; k < 4; k++) value += (a[row * 5 + k] ?? 0) * (b[k * 5 + column] ?? 0);
      out[row * 5 + column] = value;
    }
  }
  return out;
}

const scaleOffset = (factor: number, offset: number): ColorMatrix => [
  factor,
  0,
  0,
  0,
  offset,
  0,
  factor,
  0,
  0,
  offset,
  0,
  0,
  factor,
  0,
  offset,
  0,
  0,
  0,
  1,
  0,
];

/** Everything except gamma (which is not linear) folded into one matrix. */
export function imageFilterMatrix(filter: ImageFilter): ColorMatrix {
  let matrix = IDENTITY;
  const saturation = filter.saturation ?? 1;
  if (saturation !== 1) {
    const red = 0.2126 * (1 - saturation);
    const green = 0.7152 * (1 - saturation);
    const blue = 0.0722 * (1 - saturation);
    matrix = multiply(
      [
        red + saturation,
        green,
        blue,
        0,
        0,
        red,
        green + saturation,
        blue,
        0,
        0,
        red,
        green,
        blue + saturation,
        0,
        0,
        0,
        0,
        0,
        1,
        0,
      ],
      matrix,
    );
  }
  if ((filter.brightness ?? 1) !== 1)
    matrix = multiply(scaleOffset(filter.brightness ?? 1, 0), matrix);
  const contrast = filter.contrast ?? 1;
  if (contrast !== 1) matrix = multiply(scaleOffset(contrast, 0.5 * (1 - contrast)), matrix);
  if (filter.invert) matrix = multiply(scaleOffset(-1, 1), matrix);
  const channels = filter.channels;
  if (channels && (channels.r === false || channels.g === false || channels.b === false)) {
    const on = [channels.r !== false, channels.g !== false, channels.b !== false];
    matrix = matrix.map((value, i) => (i < 15 && !on[Math.floor(i / 5)] ? 0 : value));
  }
  return matrix;
}

/** True when the filter changes nothing (viewports can skip it entirely). */
export function isIdentityFilter(filter: ImageFilter | undefined): boolean {
  if (!filter) return true;
  return (
    (filter.gamma ?? 1) === 1 &&
    imageFilterMatrix(filter).every((value, i) => Math.abs(value - (IDENTITY[i] ?? 0)) < 1e-9)
  );
}
