/**
 * Byte run-length encoding: repeated (value: u8, length: LEB128 varint) pairs.
 * Masks are mostly long runs, so a typical 512² tile (256 KB) encodes to tens of bytes.
 */
export function rleEncode(data: Uint8Array): Uint8Array {
  // Worst case is 1 value byte + up to 3 varint bytes per run; grow if needed.
  let out = new Uint8Array(Math.min(data.length * 2, 4096));
  let end = 0;
  const ensure = (extra: number) => {
    if (end + extra <= out.length) return;
    const next = new Uint8Array(Math.max(out.length * 2, end + extra));
    next.set(out.subarray(0, end));
    out = next;
  };
  let i = 0;
  const length = data.length;
  const words = wordView(data);
  while (i < length) {
    const value = data[i] ?? 0;
    const j = runEnd(data, i + 1, value, words);
    let length = j - i;
    ensure(6);
    out[end] = value;
    end++;
    while (length >= 0x80) {
      out[end] = (length & 0x7f) | 0x80;
      end++;
      length >>>= 7;
    }
    out[end] = length;
    end++;
    i = j;
  }
  return out.slice(0, end);
}

/** Decodes into `out` (must have the original length). */
export function rleDecode(rle: Uint8Array, out: Uint8Array): Uint8Array {
  let i = 0;
  let end = 0;
  while (i < rle.length) {
    const value = rle[i] ?? 0;
    i++;
    let length = 0;
    let shift = 0;
    let b: number;
    do {
      b = rle[i] ?? 0;
      i++;
      length |= (b & 0x7f) << shift;
      shift += 7;
    } while (b & 0x80);
    out.fill(value, end, end + length);
    end += length;
  }
  return out;
}

/** Value at `index` without decoding the whole buffer. */
export function rleValueAt(rle: Uint8Array, index: number): number {
  let i = 0;
  let end = 0;
  while (i < rle.length) {
    const value = rle[i] ?? 0;
    i++;
    let length = 0;
    let shift = 0;
    let b: number;
    do {
      b = rle[i] ?? 0;
      i++;
      length |= (b & 0x7f) << shift;
      shift += 7;
    } while (b & 0x80);
    if (index < end + length) return value;
    end += length;
  }
  return 0;
}

/**
 * End of the run of `value` starting before `from`: the first index whose byte differs (or the
 * length). Long runs are compared 4 bytes at a time.
 */
export function runEnd(
  data: Uint8Array,
  from: number,
  value: number,
  /** A Uint32Array view of `data` (byteOffset % 4 === 0), reused across calls. */
  words: Uint32Array | undefined = wordView(data),
): number {
  const length = data.length;
  let j = from;
  while (j < length && j & 3 && data[j] === value) j++;
  if (j >= length || data[j] !== value) return j;
  if (words) {
    const pattern = (value * 0x01010101) >>> 0;
    let word = j >> 2;
    while (word < words.length && words[word] === pattern) word++;
    j = word << 2;
  }
  while (j < length && data[j] === value) j++;
  return j;
}

/** `data` as 32-bit words, or undefined when its offset is not 4-aligned. */
export function wordView(data: Uint8Array): Uint32Array | undefined {
  return data.byteOffset % 4 === 0
    ? new Uint32Array(data.buffer, data.byteOffset, data.length >> 2)
    : undefined;
}
