/**
 * Byte run-length encoding: repeated (value: u8, length: LEB128 varint) pairs.
 * Masks are mostly long runs, so a typical 512² tile (256 KB) encodes to tens of bytes.
 */
export function rleEncode(data: Uint8Array): Uint8Array {
  // Worst case is 1 value byte + up to 3 varint bytes per run; grow if needed.
  let out = new Uint8Array(Math.min(data.length * 2, 4096));
  let o = 0;
  const ensure = (n: number) => {
    if (o + n <= out.length) return;
    const next = new Uint8Array(Math.max(out.length * 2, o + n));
    next.set(out.subarray(0, o));
    out = next;
  };
  let i = 0;
  const n = data.length;
  const words = wordView(data);
  while (i < n) {
    const v = data[i] as number;
    const j = runEnd(data, i + 1, v, words);
    let len = j - i;
    ensure(6);
    out[o++] = v;
    while (len >= 0x80) {
      out[o++] = (len & 0x7f) | 0x80;
      len >>>= 7;
    }
    out[o++] = len;
    i = j;
  }
  return out.slice(0, o);
}

/** Decodes into `out` (must have the original length). */
export function rleDecode(rle: Uint8Array, out: Uint8Array): Uint8Array {
  let i = 0;
  let o = 0;
  while (i < rle.length) {
    const v = rle[i++] as number;
    let len = 0;
    let shift = 0;
    let b: number;
    do {
      b = rle[i++] as number;
      len |= (b & 0x7f) << shift;
      shift += 7;
    } while (b & 0x80);
    out.fill(v, o, o + len);
    o += len;
  }
  return out;
}

/** Value at `index` without decoding the whole buffer. */
export function rleValueAt(rle: Uint8Array, index: number): number {
  let i = 0;
  let o = 0;
  while (i < rle.length) {
    const v = rle[i++] as number;
    let len = 0;
    let shift = 0;
    let b: number;
    do {
      b = rle[i++] as number;
      len |= (b & 0x7f) << shift;
      shift += 7;
    } while (b & 0x80);
    if (index < o + len) return v;
    o += len;
  }
  return 0;
}

/**
 * End of the run of `v` starting before `from`: the first index whose byte differs (or the
 * length). Long runs are compared 4 bytes at a time.
 */
export function runEnd(
  data: Uint8Array,
  from: number,
  v: number,
  /** A Uint32Array view of `data` (byteOffset % 4 === 0), reused across calls. */
  words: Uint32Array | null = wordView(data),
): number {
  const n = data.length;
  let j = from;
  while (j < n && j & 3 && data[j] === v) j++;
  if (j >= n || data[j] !== v) return j;
  if (words) {
    const pattern = (v * 0x01010101) >>> 0;
    let w = j >> 2;
    while (w < words.length && words[w] === pattern) w++;
    j = w << 2;
  }
  while (j < n && data[j] === v) j++;
  return j;
}

/** `data` as 32-bit words, or null when its offset isn't 4-aligned. */
export function wordView(data: Uint8Array): Uint32Array | null {
  return data.byteOffset % 4 === 0
    ? new Uint32Array(data.buffer, data.byteOffset, data.length >> 2)
    : null;
}
