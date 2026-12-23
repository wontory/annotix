/**
 * How the *image* is displayed (not the labels): the knobs annotators use to see faint
 * structures. Viewports apply it on the GPU; the source pixels are never touched.
 */
export interface ImageFilter {
  /** Multiplier, 1 = unchanged. */
  brightness?: number;
  /** Around mid-grey, 1 = unchanged. */
  contrast?: number;
  /** 0 = greyscale, 1 = unchanged. */
  saturation?: number;
  /** Display gamma, 1 = unchanged (>1 brightens shadows). */
  gamma?: number;
  invert?: boolean;
  /** Turn colour channels off (e.g. look at one stain). Default all on. */
  channels?: { r?: boolean; g?: boolean; b?: boolean };
}

/** 4×5 row-major colour matrix (offsets in 0–1), as used by SVG feColorMatrix and PixiJS. */
export type ColorMatrix = number[];

const IDENTITY: ColorMatrix = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];

/** `a` after `b` (apply b first). */
function mul(a: ColorMatrix, b: ColorMatrix): ColorMatrix {
  const out = new Array<number>(20).fill(0);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 5; c++) {
      let v = c === 4 ? (a[r * 5 + 4] as number) : 0;
      for (let k = 0; k < 4; k++) v += (a[r * 5 + k] as number) * (b[k * 5 + c] as number);
      out[r * 5 + c] = v;
    }
  }
  return out;
}

const scaleOffset = (s: number, o: number): ColorMatrix => [
  s,
  0,
  0,
  0,
  o,
  0,
  s,
  0,
  0,
  o,
  0,
  0,
  s,
  0,
  o,
  0,
  0,
  0,
  1,
  0,
];

/** Everything except gamma (which is not linear) folded into one matrix. */
export function imageFilterMatrix(f: ImageFilter): ColorMatrix {
  let m = IDENTITY;
  const s = f.saturation ?? 1;
  if (s !== 1) {
    const lr = 0.2126 * (1 - s);
    const lg = 0.7152 * (1 - s);
    const lb = 0.0722 * (1 - s);
    m = mul([lr + s, lg, lb, 0, 0, lr, lg + s, lb, 0, 0, lr, lg, lb + s, 0, 0, 0, 0, 0, 1, 0], m);
  }
  if ((f.brightness ?? 1) !== 1) m = mul(scaleOffset(f.brightness ?? 1, 0), m);
  const c = f.contrast ?? 1;
  if (c !== 1) m = mul(scaleOffset(c, 0.5 * (1 - c)), m);
  if (f.invert) m = mul(scaleOffset(-1, 1), m);
  const ch = f.channels;
  if (ch && (ch.r === false || ch.g === false || ch.b === false)) {
    const on = [ch.r !== false, ch.g !== false, ch.b !== false];
    m = m.map((v, i) => (i < 15 && !on[Math.floor(i / 5)] ? 0 : v));
  }
  return m;
}

/** True when the filter changes nothing (viewports can skip it entirely). */
export function isIdentityFilter(f: ImageFilter | null | undefined): boolean {
  if (!f) return true;
  return (
    (f.gamma ?? 1) === 1 &&
    imageFilterMatrix(f).every((v, i) => Math.abs(v - (IDENTITY[i] as number)) < 1e-9)
  );
}
