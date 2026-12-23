import { polygonRowSpans } from './polygon';
import { unionRect } from './rect';
import { rleDecode, rleEncode, rleValueAt, runEnd } from './rle';
import type { Rect, Size } from './types';

/** Dirty region inside one tile, in tile-local pixels. max is exclusive. */
export interface TileDirty {
  tx: number;
  ty: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * What a recorded edit changed, for your undo stack. Tile states are stored
 * run-length encoded, so a brush stroke over solid areas costs bytes, not megabytes.
 */
export interface MaskPatch {
  tiles: {
    tx: number;
    ty: number;
    before: Uint8Array | undefined;
    after: Uint8Array | undefined;
  }[];
  /** Memory the patch holds, in bytes. */
  bytes: number;
}

export interface MaskRecorder {
  /** Stops recording and returns what changed. */
  end(): MaskPatch;
}

export interface MaskDataOptions {
  /** Tile edge in pixels. Default 512. */
  tileSize?: number;
  /**
   * Decompressed tiles kept in memory before the least recently used ones are
   * compressed again. Default 64 MB (256 tiles of 512²).
   */
  maxRawBytes?: number;
}

export interface MaskMemoryStats {
  tiles: number;
  /** Tiles held decompressed. */
  rawTiles: number;
  /** Tiles stored as a single value. */
  uniformTiles: number;
  rawBytes: number;
  compressedBytes: number;
}

interface Entry {
  /** Authoritative when set. */
  raw: Uint8Array | null;
  /** RLE bytes, authoritative when raw is null and fill < 0. */
  rle: Uint8Array | null;
  /** Every pixel has this value (>= 0), or -1. */
  fill: number;
  lastUse: number;
  /** Compression didn't pay off; keep raw until modified. */
  incompressible: boolean;
}

const now = () => globalThis.performance?.now() ?? Date.now();

interface SpanRows {
  /** First image row. */
  top: number;
  /** Per row from `top`: span [lo, hi) in image px; empty when lo >= hi. */
  lo: Int32Array;
  hi: Int32Array;
  /** A second span per row (a continued stroke: the new part left and right of the old cap). */
  lo2: Int32Array;
  hi2: Int32Array;
}

function spanRows(top: number, bottom: number): SpanRows {
  const n = Math.max(0, bottom - top + 1);
  return {
    top,
    lo: new Int32Array(n),
    hi: new Int32Array(n),
    lo2: new Int32Array(n),
    hi2: new Int32Array(n),
  };
}

function uniformRle(value: number, length: number): Uint8Array {
  const out = [value];
  let len = length;
  while (len >= 0x80) {
    out.push((len & 0x7f) | 0x80);
    len >>>= 7;
  }
  out.push(len);
  return Uint8Array.from(out);
}

/**
 * A single-channel mask over an image of any size, stored as sparse square tiles.
 * Values are 0–255 (0 = empty), so soft masks / probability maps work too.
 *
 * Memory: tiles never painted cost nothing; solid tiles are a single number;
 * other idle tiles are run-length encoded. Only recently used tiles are kept
 * decompressed, bounded by `maxRawBytes`.
 */
export class MaskData {
  readonly tileSize: number;
  readonly width: number;
  readonly height: number;
  readonly cols: number;
  readonly rows: number;
  private tiles = new Map<number, Entry>();
  private listeners = new Set<(dirty: TileDirty[]) => void>();
  private pending = new Map<number, TileDirty>();
  private recording: Map<number, Uint8Array | undefined> | null = null;
  private batchDepth = 0;
  private rawBytes = 0;
  private maxRawBytes: number;
  private scratch: Uint8Array;
  /** Painted-pixel bounds per tile (null = tile is all zero), filled lazily. */
  private contentCache = new Map<number, Rect | null>();
  private countCache = new Map<number, number>();
  /** Tile thumbnails, with the tile rows [min, max) changed since they were made. */
  private thumbCache = new Map<number, { t: Uint8Array; dirty: [number, number] | null }>();
  private areaCache: number | undefined;
  /** Union of all tiles' content; undefined = stale. */
  private boundsCache: Rect | null | undefined = null;
  /** Tile row currently being painted; protected from budget compression. */
  private band = -1;

  constructor(imageSize: Size, options: MaskDataOptions = {}) {
    this.tileSize = options.tileSize ?? 512;
    this.width = Math.ceil(imageSize.width);
    this.height = Math.ceil(imageSize.height);
    this.cols = Math.ceil(this.width / this.tileSize);
    this.rows = Math.ceil(this.height / this.tileSize);
    this.maxRawBytes = options.maxRawBytes ?? 64 * 1024 * 1024;
    this.scratch = new Uint8Array(this.tileSize * this.tileSize);
  }

  get tileCount(): number {
    return this.tiles.size;
  }

  key(tx: number, ty: number): number {
    return ty * this.cols + tx;
  }

  hasTile(tx: number, ty: number): boolean {
    return this.tiles.has(this.key(tx, ty));
  }

  /**
   * Decompressed tile, kept hot for further reads/writes. Treat it as read-only;
   * change pixels through the paint methods or `setTile`.
   */
  getTile(tx: number, ty: number): Uint8Array | undefined {
    const k = this.key(tx, ty);
    if (!this.tiles.has(k)) return undefined;
    const raw = this.hot(k);
    this.enforceBudget(Math.floor(k / this.cols), k);
    return raw;
  }

  /**
   * Reads a tile without keeping it decompressed: returns the live buffer if the tile is hot,
   * otherwise decodes into `out` (or an internal scratch buffer, valid until the next call).
   * Use this to render or export many tiles without blowing the memory budget.
   */
  readTile(tx: number, ty: number, out?: Uint8Array): Uint8Array | undefined {
    const e = this.tiles.get(this.key(tx, ty));
    if (!e) return undefined;
    if (e.raw) return e.raw;
    const buf = out ?? this.scratch;
    if (e.fill >= 0) return buf.fill(e.fill);
    return rleDecode(e.rle as Uint8Array, buf);
  }

  /** The value if every pixel of the tile is the same (cheap to render), else undefined. */
  tileFill(tx: number, ty: number): number | undefined {
    const e = this.tiles.get(this.key(tx, ty));
    return e && e.fill >= 0 ? e.fill : undefined;
  }

  /** Mask value at an image pixel (0 if empty). Cheap; doesn't decompress. */
  getValue(x: number, y: number): number {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px < 0 || py < 0 || px >= this.width || py >= this.height) return 0;
    const ts = this.tileSize;
    const tx = Math.floor(px / ts);
    const ty = Math.floor(py / ts);
    const e = this.tiles.get(this.key(tx, ty));
    if (!e) return 0;
    const i = (py - ty * ts) * ts + (px - tx * ts);
    if (e.raw) return e.raw[i] as number;
    if (e.fill >= 0) return e.fill;
    return rleValueAt(e.rle as Uint8Array, i);
  }

  /** Replaces a whole tile (e.g. loading data). Pass undefined to clear it. */
  setTile(tx: number, ty: number, data: Uint8Array | undefined): void {
    const k = this.key(tx, ty);
    this.recordBefore(k);
    this.dropEntry(k);
    if (data) {
      if (data.length !== this.tileSize * this.tileSize)
        throw new Error('annotix: tile size mismatch');
      this.tiles.set(k, { raw: data, rle: null, fill: -1, lastUse: now(), incompressible: false });
      this.rawBytes += data.length;
    }
    this.markDirty(tx, ty, 0, 0, this.tileSize, this.tileSize);
    this.flushIfIdle();
  }

  /** The tile run-length encoded (see `rleEncode`), e.g. to save it. */
  encodeTile(tx: number, ty: number): Uint8Array | undefined {
    const e = this.tiles.get(this.key(tx, ty));
    return e ? this.encodeEntry(e) : undefined;
  }

  /** Loads a tile produced by `encodeTile`. */
  setEncodedTile(tx: number, ty: number, rle: Uint8Array | undefined): void {
    const k = this.key(tx, ty);
    this.recordBefore(k);
    this.dropEntry(k);
    if (rle) this.tiles.set(k, { raw: null, rle, fill: -1, lastUse: now(), incompressible: false });
    this.markDirty(tx, ty, 0, 0, this.tileSize, this.tileSize);
    this.flushIfIdle();
  }

  forEachTileKey(fn: (tx: number, ty: number) => void): void {
    for (const k of this.tiles.keys()) fn(k % this.cols, Math.floor(k / this.cols));
  }

  /** Visits every tile's pixels. `data` is only valid during the callback. */
  forEachTile(fn: (tx: number, ty: number, data: Uint8Array) => void): void {
    for (const k of Array.from(this.tiles.keys())) {
      const tx = k % this.cols;
      const ty = Math.floor(k / this.cols);
      const d = this.readTile(tx, ty);
      if (d) fn(tx, ty, d);
    }
  }

  /** Image-space bounds of a tile, clipped to the image. */
  tileBounds(tx: number, ty: number): Rect {
    const x = tx * this.tileSize;
    const y = ty * this.tileSize;
    return {
      x,
      y,
      width: Math.min(this.tileSize, this.width - x),
      height: Math.min(this.tileSize, this.height - y),
    };
  }

  /**
   * Bounds of all non-zero pixels in image px, or null if the mask is empty.
   * Cached per tile, so after an edit only the changed tiles are rescanned.
   */
  getBounds(): Rect | null {
    if (this.boundsCache !== undefined) return this.boundsCache;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const k of this.tiles.keys()) {
      const r = this.tileContent(k);
      if (!r) continue;
      x0 = Math.min(x0, r.x);
      y0 = Math.min(y0, r.y);
      x1 = Math.max(x1, r.x + r.width);
      y1 = Math.max(y1, r.y + r.height);
    }
    this.boundsCache = x1 > x0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
    return this.boundsCache;
  }

  /**
   * Number of non-zero pixels. Cached per tile like `getBounds`: while painting only the
   * touched tiles are recounted, so it is cheap enough to show live (e.g. in a label tag).
   */
  area(): number {
    if (this.areaCache !== undefined) return this.areaCache;
    let n = 0;
    for (const k of this.tiles.keys()) {
      let c = this.countCache.get(k);
      if (c === undefined) {
        const tx = k % this.cols;
        const ty = Math.floor(k / this.cols);
        const fill = this.tileFill(tx, ty);
        if (fill !== undefined) {
          const b = this.tileBounds(tx, ty);
          c = fill > 0 ? b.width * b.height : 0;
        } else {
          const d = this.readTile(tx, ty) as Uint8Array;
          c = countNonZero(d, 0, d.length);
        }
        this.countCache.set(k, c);
      }
      n += c;
    }
    this.areaCache = n;
    return n;
  }

  /** Side of `tileThumb` (tileSize / 32, at least 1). */
  get thumbSize(): number {
    return Math.max(1, Math.floor(this.tileSize / 32));
  }

  /**
   * A tiny max-downsampled copy of a tile (`thumbSize`², 8×8 for 256 px tiles), cached until
   * the tile changes. Renderers build zoomed-out overviews from these without decoding tiles.
   * Empty tiles give undefined.
   */
  tileThumb(tx: number, ty: number): Uint8Array | undefined {
    const k = this.key(tx, ty);
    if (!this.tiles.has(k)) return undefined;
    const ts = this.tileSize;
    const n = this.thumbSize;
    const f = ts / n;
    let c = this.thumbCache.get(k);
    if (!c) {
      c = { t: new Uint8Array(n * n), dirty: [0, ts] };
      this.thumbCache.set(k, c);
    }
    if (c.dirty) {
      const fill = this.tileFill(tx, ty);
      if (fill !== undefined) c.t.fill(fill);
      else {
        // Only the thumbnail rows the edits touched: a brush stroke changes a few.
        const rows = [Math.floor(c.dirty[0] / f), Math.ceil(c.dirty[1] / f)] as const;
        downsampleTile(this.readTile(tx, ty, this.scratch) as Uint8Array, ts, f, c.t, rows);
      }
      c.dirty = null;
    }
    return c.t;
  }

  /** Largest value in a tile (0 if empty), from its thumbnail. */
  tileMax(tx: number, ty: number): number {
    const t = this.tileThumb(tx, ty);
    if (!t) return 0;
    let m = 0;
    for (let i = 0; i < t.length; i++) if ((t[i] as number) > m) m = t[i] as number;
    return m;
  }

  private tileContent(k: number): Rect | null {
    const cached = this.contentCache.get(k);
    if (cached !== undefined) return cached;
    const tx = k % this.cols;
    const ty = Math.floor(k / this.cols);
    const tb = this.tileBounds(tx, ty);
    let r: Rect | null = null;
    const fill = this.tileFill(tx, ty);
    if (fill !== undefined) r = fill > 0 ? tb : null;
    else {
      const d = this.readTile(tx, ty) as Uint8Array;
      const ts = this.tileSize;
      let minX = ts;
      let minY = ts;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < tb.height; y++) {
        const row = y * ts;
        let a = 0;
        while (a < tb.width && d[row + a] === 0) a++;
        if (a === tb.width) continue;
        let b = tb.width - 1;
        while (d[row + b] === 0) b--;
        if (a < minX) minX = a;
        if (b > maxX) maxX = b;
        if (minY === ts) minY = y;
        maxY = y;
      }
      if (maxX >= 0)
        r = { x: tb.x + minX, y: tb.y + minY, width: maxX - minX + 1, height: maxY - minY + 1 };
    }
    this.contentCache.set(k, r);
    return r;
  }

  onChange(fn: (dirty: TileDirty[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Groups several paint calls into one change notification. */
  batch(fn: () => void): void {
    this.batchDepth++;
    try {
      fn();
    } finally {
      this.batchDepth--;
      this.flushIfIdle();
    }
  }

  /** Starts recording tile states so the caller can undo/redo. Only one recording at a time. */
  record(): MaskRecorder {
    if (this.recording) throw new Error('annotix: mask is already recording');
    const before = new Map<number, Uint8Array | undefined>();
    this.recording = before;
    return {
      end: () => {
        this.recording = null;
        const tiles: MaskPatch['tiles'] = [];
        let bytes = 0;
        for (const [k, b] of before) {
          const e = this.tiles.get(k);
          const after = e ? this.encodeEntry(e) : undefined;
          bytes += (b?.length ?? 0) + (after?.length ?? 0);
          tiles.push({ tx: k % this.cols, ty: Math.floor(k / this.cols), before: b, after });
        }
        return { tiles, bytes };
      },
    };
  }

  applyPatch(patch: MaskPatch, direction: 'undo' | 'redo'): void {
    this.batch(() => {
      for (const t of patch.tiles)
        this.setEncodedTile(t.tx, t.ty, direction === 'undo' ? t.before : t.after);
    });
  }

  /**
   * Shifts every pixel by whole image px (rounded). Pixels pushed past the image edge are lost.
   * Works tile by tile: uniform regions stay uniform, so even huge fills move cheaply.
   * Record it like any paint call to undo it.
   */
  translate(dx: number, dy: number): void {
    const ox = Math.round(dx);
    const oy = Math.round(dy);
    if (!ox && !oy) return;
    const ts = this.tileSize;
    // Snapshot sources first: the destination overwrites them.
    type Src = { fill: number; rle: Uint8Array | null };
    const src = new Map<number, Src>();
    for (const [k, e] of this.tiles)
      src.set(
        k,
        e.fill >= 0 ? { fill: e.fill, rle: null } : { fill: -1, rle: this.encodeEntry(e) },
      );
    const dest = new Set<number>();
    for (const k of src.keys()) {
      const x0 = (k % this.cols) * ts + ox;
      const y0 = Math.floor(k / this.cols) * ts + oy;
      for (let ty = Math.floor(y0 / ts); ty <= Math.floor((y0 + ts - 1) / ts); ty++)
        for (let tx = Math.floor(x0 / ts); tx <= Math.floor((x0 + ts - 1) / ts); tx++)
          if (tx >= 0 && ty >= 0 && tx < this.cols && ty < this.rows) dest.add(ty * this.cols + tx);
    }
    const decoded = new Uint8Array(ts * ts);
    this.batch(() => {
      for (const k of src.keys())
        if (!dest.has(k)) this.setTile(k % this.cols, Math.floor(k / this.cols), undefined);
      for (const k of dest) {
        const tx = k % this.cols;
        const ty = Math.floor(k / this.cols);
        // Destination tile in source coordinates.
        const sx0 = tx * ts - ox;
        const sy0 = ty * ts - oy;
        // Up to 4 source tiles overlap it. Pixels outside the image must stay empty.
        const validW = Math.min(ts, this.width - tx * ts);
        const validH = Math.min(ts, this.height - ty * ts);
        const pieces: {
          s: Src | undefined;
          x: number;
          y: number;
          w: number;
          h: number;
          sx: number;
          sy: number;
        }[] = [];
        for (let sty = Math.floor(sy0 / ts); sty <= Math.floor((sy0 + ts - 1) / ts); sty++)
          for (let stx = Math.floor(sx0 / ts); stx <= Math.floor((sx0 + ts - 1) / ts); stx++) {
            const ax = Math.max(sx0, stx * ts);
            const ay = Math.max(sy0, sty * ts);
            const bx = Math.min(sx0 + validW, (stx + 1) * ts);
            const by = Math.min(sy0 + validH, (sty + 1) * ts);
            if (ax >= bx || ay >= by) continue;
            const inGrid = stx >= 0 && sty >= 0 && stx < this.cols && sty < this.rows;
            pieces.push({
              s: inGrid ? src.get(sty * this.cols + stx) : undefined,
              x: ax - sx0,
              y: ay - sy0,
              w: bx - ax,
              h: by - ay,
              sx: ax - stx * ts,
              sy: ay - sty * ts,
            });
          }
        // Whole (valid) tile covered by one uniform value → keep it uniform.
        const full = validW === ts && validH === ts;
        const v0 = pieces[0]?.s?.fill ?? (pieces[0]?.s ? -1 : 0);
        if (full && v0 >= 0 && pieces.every((p) => (p.s ? p.s.fill : 0) === v0)) {
          if (v0 === 0) this.setTile(tx, ty, undefined);
          else this.setUniform(tx, ty, v0);
          continue;
        }
        const out = new Uint8Array(ts * ts);
        let any = false;
        for (const p of pieces) {
          if (!p.s || p.s.fill === 0) continue;
          any = true;
          if (p.s.fill > 0) {
            for (let r = 0; r < p.h; r++)
              out.fill(p.s.fill, (p.y + r) * ts + p.x, (p.y + r) * ts + p.x + p.w);
            continue;
          }
          rleDecode(p.s.rle as Uint8Array, decoded);
          for (let r = 0; r < p.h; r++) {
            const from = (p.sy + r) * ts + p.sx;
            out.set(decoded.subarray(from, from + p.w), (p.y + r) * ts + p.x);
          }
        }
        this.setTile(tx, ty, any ? out : undefined);
        this.enforceBudget(-1, k);
      }
    });
  }

  clear(): void {
    this.batch(() => {
      for (const k of Array.from(this.tiles.keys()))
        this.setTile(k % this.cols, Math.floor(k / this.cols), undefined);
    });
  }

  /**
   * Compresses decompressed tiles not used for `idleMs` (default 2000). The renderer calls
   * this periodically; call it yourself after big programmatic edits if you like.
   * `budgetMs` stops early (after at least one tile) so a frame isn't held up; returns
   * whether idle tiles are left.
   */
  compact(idleMs = 2000, budgetMs = Number.POSITIVE_INFINITY): boolean {
    const start = now();
    const cutoff = start - idleMs;
    let done = 0;
    for (const [k, e] of this.tiles) {
      if (!e.raw || e.incompressible || e.lastUse > cutoff) continue;
      if (done > 0 && now() - start > budgetMs) return true;
      this.compress(k, e);
      done++;
    }
    return false;
  }

  memory(): MaskMemoryStats {
    let rawTiles = 0;
    let uniformTiles = 0;
    let compressedBytes = 0;
    for (const e of this.tiles.values()) {
      if (e.raw) rawTiles++;
      else if (e.fill >= 0) uniformTiles++;
      else compressedBytes += e.rle?.length ?? 0;
    }
    return {
      tiles: this.tiles.size,
      rawTiles,
      uniformTiles,
      rawBytes: this.rawBytes,
      compressedBytes,
    };
  }

  // ---------- painting ----------

  paintCircle(cx: number, cy: number, radius: number, value = 255): void {
    const bounds = this.boundsCache;
    const area = this.areaCache;
    const r2c = radius * radius;
    const covered = this.fillCoveredTiles(
      cx - radius,
      cy - radius,
      cx + radius,
      cy + radius,
      (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r2c,
      value,
    );
    const y0 = Math.max(0, Math.floor(cy - radius));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + radius));
    const r2 = radius * radius;
    const rows = spanRows(y0, y1);
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      if (dy * dy > r2) continue;
      const half = Math.sqrt(r2 - dy * dy);
      rows.lo[y - y0] = Math.ceil(cx - half - 0.5);
      rows.hi[y - y0] = Math.floor(cx + half - 0.5) + 1;
    }
    this.keepArea(area, covered + this.paintRows(rows, value, bounds));
    this.flushIfIdle();
  }

  /**
   * Paints a round-capped line (a brush stroke segment).
   *
   * `continued`: the start cap was painted already, by the previous segment of the same stroke
   * (same radius and value) or a `paintCircle` there. Only the new part is written then, which
   * for a big brush moved a little is a thin crescent instead of the whole capsule. The result
   * is the same pixels.
   */
  paintStroke(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    radius: number,
    value = 255,
    options: { continued?: boolean } = {},
  ): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) {
      if (!options.continued) this.paintCircle(x0, y0, radius, value);
      return;
    }
    const continued = !!options.continued;
    const bounds = this.boundsCache;
    const area = this.areaCache;
    const r2s = radius * radius;
    const covered = this.fillCoveredTiles(
      Math.min(x0, x1) - radius,
      Math.min(y0, y1) - radius,
      Math.max(x0, x1) + radius,
      Math.max(y0, y1) + radius,
      (x, y) => {
        const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (len * len)));
        return (x - x0 - t * dx) ** 2 + (y - y0 - t * dy) ** 2 <= r2s;
      },
      value,
    );
    const nx = (-dy / len) * radius;
    const ny = (dx / len) * radius;
    const quad = [x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny];
    const top = Math.max(0, Math.floor(Math.min(y0, y1) - radius));
    const bottom = Math.min(this.height - 1, Math.ceil(Math.max(y0, y1) + radius));
    const r2 = radius * radius;
    const rows = spanRows(top, bottom);
    for (let y = top; y <= bottom; y++) {
      const py = y + 0.5;
      let lo = Number.POSITIVE_INFINITY;
      let hi = Number.NEGATIVE_INFINITY;
      for (const [cx, cy] of [
        [x0, y0],
        [x1, y1],
      ] as const) {
        const d = py - cy;
        if (d * d <= r2) {
          const h = Math.sqrt(r2 - d * d);
          lo = Math.min(lo, cx - h);
          hi = Math.max(hi, cx + h);
        }
      }
      // Convex quad row span.
      for (let i = 0; i < 4; i++) {
        const ax = quad[i * 2] as number;
        const ay = quad[i * 2 + 1] as number;
        const bx = quad[((i + 1) % 4) * 2] as number;
        const by = quad[((i + 1) % 4) * 2 + 1] as number;
        if (ay > py !== by > py) {
          const x = ax + ((py - ay) * (bx - ax)) / (by - ay);
          lo = Math.min(lo, x);
          hi = Math.max(hi, x);
        }
      }
      if (lo > hi) continue;
      const a = Math.ceil(lo - 0.5);
      const b = Math.floor(hi - 0.5) + 1;
      const i = y - top;
      // Minus the start cap's span, computed exactly as the cap that painted it.
      const d0 = py - y0;
      if (continued && d0 * d0 <= r2) {
        const h = Math.sqrt(r2 - d0 * d0);
        const ca = Math.ceil(x0 - h - 0.5);
        const cb = Math.floor(x0 + h - 0.5) + 1;
        rows.lo[i] = a;
        rows.hi[i] = Math.min(b, ca);
        rows.lo2[i] = Math.max(a, cb);
        rows.hi2[i] = b;
      } else {
        rows.lo[i] = a;
        rows.hi[i] = b;
      }
    }
    this.keepArea(area, covered + this.paintRows(rows, value, bounds));
    this.flushIfIdle();
  }

  /** Scanline fill with the annotix fill rule (nonzero outer ring minus holes). Rings are flat arrays. */
  paintPolygon(rings: readonly (readonly number[])[], value = 255): void {
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const ring of rings) {
      for (let i = 1; i < ring.length; i += 2) {
        minY = Math.min(minY, ring[i] as number);
        maxY = Math.max(maxY, ring[i] as number);
      }
    }
    if (!Number.isFinite(minY)) return;
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(this.height - 1, Math.ceil(maxY));
    const ts = this.tileSize;
    // Work one tile row (band) at a time: tiles the polygon covers completely are set to a
    // single value without touching pixels; only the remaining spans are written.
    for (let bandY = Math.floor(y0 / ts) * ts; bandY <= y1; bandY += ts) {
      const ty = bandY / ts;
      const by0 = Math.max(y0, bandY);
      const by1 = Math.min(y1, bandY + ts - 1);
      const bandRows = Math.min(ts, this.height - bandY);
      const rowSpans: number[][] = [];
      const full = new Map<number, number>();
      for (let y = by0; y <= by1; y++) {
        const xs = polygonRowSpans(rings, y + 0.5);
        const spans: number[] = [];
        for (let i = 0; i + 1 < xs.length; i += 2) {
          const a = Math.max(0, Math.ceil((xs[i] as number) - 0.5));
          const b = Math.min(this.width, Math.ceil((xs[i + 1] as number) - 0.5));
          if (a >= b) continue;
          spans.push(a, b);
          for (
            let tx = Math.ceil(a / ts);
            tx < this.cols && Math.min((tx + 1) * ts, this.width) <= b;
            tx++
          ) {
            full.set(tx, (full.get(tx) ?? 0) + 1);
          }
        }
        rowSpans.push(spans);
      }
      for (const [tx, rows] of full) if (rows === bandRows) this.setUniform(tx, ty, value);
      for (let r = 0; r < rowSpans.length; r++) {
        const spans = rowSpans[r] as number[];
        for (let i = 0; i < spans.length; i += 2) {
          this.writeSpan(by0 + r, spans[i] as number, spans[i + 1] as number, value);
        }
      }
    }
    this.flushIfIdle();
  }

  /**
   * Copy the pixels of an image rect into a row-major buffer of `width × height` bytes
   * (outside the mask reads 0). For exports and model inputs; tiles aren't kept decompressed.
   */
  readRegion(rect: Rect, out?: Uint8Array): Uint8Array {
    const x0 = Math.floor(rect.x);
    const y0 = Math.floor(rect.y);
    const w = Math.max(0, Math.round(rect.width));
    const h = Math.max(0, Math.round(rect.height));
    const buf = out ?? new Uint8Array(w * h);
    if (out) buf.fill(0, 0, w * h);
    const ts = this.tileSize;
    const cx0 = Math.max(0, x0);
    const cy0 = Math.max(0, y0);
    const cx1 = Math.min(this.width, x0 + w);
    const cy1 = Math.min(this.height, y0 + h);
    if (cx1 <= cx0 || cy1 <= cy0) return buf;
    for (let ty = Math.floor(cy0 / ts); ty <= Math.floor((cy1 - 1) / ts); ty++)
      for (let tx = Math.floor(cx0 / ts); tx <= Math.floor((cx1 - 1) / ts); tx++) {
        if (!this.hasTile(tx, ty)) continue;
        const ax = Math.max(cx0, tx * ts);
        const bx = Math.min(cx1, (tx + 1) * ts);
        const ay = Math.max(cy0, ty * ts);
        const by = Math.min(cy1, (ty + 1) * ts);
        const fill = this.tileFill(tx, ty);
        if (fill !== undefined) {
          for (let y = ay; y < by; y++)
            buf.fill(fill, (y - y0) * w + ax - x0, (y - y0) * w + bx - x0);
          continue;
        }
        const d = this.readTile(tx, ty) as Uint8Array;
        for (let y = ay; y < by; y++) {
          const src = (y - ty * ts) * ts - tx * ts;
          buf.set(d.subarray(src + ax, src + bx), (y - y0) * w + ax - x0);
        }
      }
    return buf;
  }

  /**
   * Write a row-major `width × height` buffer into an image rect (clipped to the mask), e.g. a
   * model's output or an imported mask. Equal runs are written as spans, so large flat areas
   * stay cheap. `skipZero` paints only the non-zero pixels (merge instead of replace).
   * Recorded like any paint (undoable with `record()`).
   */
  writeRegion(rect: Rect, data: ArrayLike<number>, options: { skipZero?: boolean } = {}): void {
    const x0 = Math.floor(rect.x);
    const y0 = Math.floor(rect.y);
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    for (let r = 0; r < h; r++) {
      const y = y0 + r;
      if (y < 0 || y >= this.height) continue;
      const row = r * w;
      let i = 0;
      while (i < w) {
        const v = data[row + i] as number;
        let j = i + 1;
        while (j < w && data[row + j] === v) j++;
        if (!(options.skipZero && v === 0)) this.writeSpan(y, x0 + i, x0 + j, v);
        i = j;
      }
    }
    this.flushIfIdle();
  }

  // ---------- internals ----------

  /**
   * Writes per-row spans tile by tile: a tile that already holds the value (solid after
   * `fillCoveredTiles`, or empty under the eraser) costs one lookup instead of one per row.
   * Painting a value only grows the bounds, so they are extended instead of rescanned.
   */
  private paintRows(rows: SpanRows, value: number, bounds: Rect | null | undefined): number {
    const { top, lo, hi, lo2, hi2 } = rows;
    const n = lo.length;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = -1;
    let y1 = -1;
    for (const [L, H] of [
      [lo, hi],
      [lo2, hi2],
    ] as const) {
      for (let i = 0; i < n; i++) {
        const a = Math.max(0, L[i] as number);
        const b = Math.min(this.width, H[i] as number);
        L[i] = a;
        H[i] = b;
        if (a >= b) continue;
        if (a < x0) x0 = a;
        if (b > x1) x1 = b;
        if (y0 < 0 || top + i < y0) y0 = top + i;
        if (top + i + 1 > y1) y1 = top + i + 1;
      }
    }
    if (y0 < 0) return 0;
    const ts = this.tileSize;
    let delta = 0;
    for (let ty = Math.floor(y0 / ts); ty <= Math.floor((y1 - 1) / ts); ty++) {
      const rFrom = Math.max(y0, ty * ts);
      const rTo = Math.min(y1, (ty + 1) * ts);
      if (ty !== this.band) {
        this.band = ty;
        this.enforceBudget(ty);
      }
      for (let tx = Math.floor(x0 / ts); tx <= Math.floor((x1 - 1) / ts); tx++) {
        const k = ty * this.cols + tx;
        const e = this.tiles.get(k);
        if (!e && value === 0) continue;
        if (e && e.fill === value) continue;
        const ta = tx * ts;
        const tb = ta + ts;
        let tile: Uint8Array | null = null;
        let words: Uint32Array | null | undefined;
        // Painting 255 only raises pixels: keep an up-to-date thumbnail current in place.
        const tn = this.thumbSize;
        let thumb = value === 255 ? this.thumbCache.get(k) : undefined;
        let keepThumb = !!thumb && !thumb.dirty;
        const tf = ts / tn;
        // Painted pixels in the tile, kept current span by span (NaN: unknown, recount later).
        let count = e ? (this.countCache.get(k) ?? Number.NaN) : 0;
        const before = count;
        let minX = ts;
        let maxX = 0;
        let minY = ts;
        let maxY = 0;
        for (let y = rFrom; y < rTo; y++) {
          for (let part = 0; part < 2; part++) {
            const a = Math.max((part ? lo2 : lo)[y - top] as number, ta);
            const b = Math.min((part ? hi2 : hi)[y - top] as number, tb);
            if (a >= b) continue;
            if (!tile) {
              this.recordBefore(k);
              if (!e) {
                tile = new Uint8Array(ts * ts);
                this.tiles.set(k, {
                  raw: tile,
                  rle: null,
                  fill: -1,
                  lastUse: now(),
                  incompressible: false,
                });
                this.rawBytes += tile.length;
                if (value === 255) {
                  // A new tile starts empty, so does its thumbnail.
                  thumb = { t: new Uint8Array(tn * tn), dirty: null };
                  this.thumbCache.set(k, thumb);
                  keepThumb = true;
                }
              } else {
                tile = this.hot(k);
                e.incompressible = false;
              }
            }
            const ly = y - ty * ts;
            const from = ly * ts + a - ta;
            const to = ly * ts + b - ta;
            if (!Number.isNaN(count)) {
              if (words === undefined)
                words =
                  tile.byteOffset % 4 === 0
                    ? new Uint32Array(tile.buffer, tile.byteOffset, tile.length >> 2)
                    : null;
              count += (value !== 0 ? to - from : 0) - countNonZero(tile, from, to, words);
            }
            tile.fill(value, from, to);
            if (keepThumb) {
              const t = (thumb as { t: Uint8Array }).t;
              const row = Math.floor(ly / tf) * tn;
              t.fill(255, row + Math.floor((a - ta) / tf), row + Math.floor((b - ta - 1) / tf) + 1);
            }
            if (a - ta < minX) minX = a - ta;
            if (b - ta > maxX) maxX = b - ta;
            if (ly < minY) minY = ly;
            maxY = ly + 1;
          }
        }
        if (tile) {
          this.markDirty(tx, ty, minX, minY, maxX, maxY);
          if (keepThumb) (thumb as { dirty: unknown }).dirty = null;
          if (!Number.isNaN(count)) this.countCache.set(k, count);
          delta += count - before;
        }
      }
    }
    if (value !== 0 && bounds !== undefined) {
      const r = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
      this.boundsCache = bounds ? unionRect(bounds, r) : r;
    }
    return delta;
  }

  /** Restores the area after a paint whose pixel delta is known (NaN: leave it to recount). */
  private keepArea(before: number | undefined, delta: number): void {
    if (before !== undefined && !Number.isNaN(delta)) this.areaCache = before + delta;
  }

  /**
   * Big brushes (zoomed out on a gigapixel image) cover whole tiles: set those to one value in
   * O(1) instead of writing every row (and keeping a raw buffer). `inside` tests a point
   * against a convex shape, so a tile whose four corner pixels are inside is inside entirely.
   * The row spans that follow skip these tiles, as they already hold the value.
   */
  private fillCoveredTiles(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    inside: (x: number, y: number) => boolean,
    value: number,
  ): number {
    const ts = this.tileSize;
    // Only worth it when the shape spans at least one full tile.
    if (maxX - minX < ts || maxY - minY < ts) return 0;
    let delta = 0;
    const tx0 = Math.max(0, Math.floor(minX / ts));
    const ty0 = Math.max(0, Math.floor(minY / ts));
    const tx1 = Math.min(this.cols - 1, Math.floor(maxX / ts));
    const ty1 = Math.min(this.rows - 1, Math.floor(maxY / ts));
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const b = this.tileBounds(tx, ty);
        // A uniform tile is drawn full size: leave the image's ragged edge tiles to the spans.
        if (b.width < ts || b.height < ts) continue;
        const l = b.x + 0.5;
        const t = b.y + 0.5;
        const r = b.x + b.width - 0.5;
        const btm = b.y + b.height - 0.5;
        if (inside(l, t) && inside(r, t) && inside(l, btm) && inside(r, btm))
          delta += this.setUniform(tx, ty, value);
      }
    }
    return delta;
  }

  /** Sets a whole tile to one value without allocating pixels. */
  /** Returns the change in painted pixels, NaN if the tile's old count wasn't known. */
  private setUniform(tx: number, ty: number, value: number): number {
    const k = this.key(tx, ty);
    const e = this.tiles.get(k);
    if ((!e && value === 0) || e?.fill === value) return 0;
    const before = e ? (this.countCache.get(k) ?? Number.NaN) : 0;
    this.recordBefore(k);
    this.dropEntry(k);
    if (value !== 0)
      this.tiles.set(k, {
        raw: null,
        rle: null,
        fill: value,
        lastUse: now(),
        incompressible: false,
      });
    this.markDirty(tx, ty, 0, 0, this.tileSize, this.tileSize);
    const b = this.tileBounds(tx, ty);
    const after = value !== 0 ? b.width * b.height : 0;
    if (value !== 0) this.countCache.set(k, after);
    return after - before;
  }

  /** Writes [x0, x1) on row y. */
  private writeSpan(y: number, x0: number, x1: number, value: number): void {
    const a = Math.max(0, x0);
    const b = Math.min(this.width, x1);
    if (a >= b || y < 0 || y >= this.height) return;
    const ts = this.tileSize;
    const ty = Math.floor(y / ts);
    if (ty !== this.band) {
      this.band = ty;
      this.enforceBudget(ty);
    }
    const ly = y - ty * ts;
    for (let tx = Math.floor(a / ts); tx <= Math.floor((b - 1) / ts); tx++) {
      const k = ty * this.cols + tx;
      const e = this.tiles.get(k);
      // Nothing would change: skip without decompressing.
      if (!e && value === 0) continue;
      if (e && e.fill === value) continue;
      this.recordBefore(k);
      let tile: Uint8Array;
      if (!e) {
        tile = new Uint8Array(ts * ts);
        this.tiles.set(k, {
          raw: tile,
          rle: null,
          fill: -1,
          lastUse: now(),
          incompressible: false,
        });
        this.rawBytes += tile.length;
      } else {
        tile = this.hot(k);
        e.incompressible = false;
      }
      const la = Math.max(a, tx * ts) - tx * ts;
      const lb = Math.min(b, (tx + 1) * ts) - tx * ts;
      tile.fill(value, ly * ts + la, ly * ts + lb);
      this.markDirty(tx, ty, la, ly, lb, ly + 1);
    }
  }

  /** Makes the tile's raw buffer authoritative and returns it. */
  private hot(k: number): Uint8Array {
    const e = this.tiles.get(k) as Entry;
    e.lastUse = now();
    if (e.raw) return e.raw;
    const raw = new Uint8Array(this.tileSize * this.tileSize);
    if (e.fill >= 0) raw.fill(e.fill);
    else rleDecode(e.rle as Uint8Array, raw);
    e.raw = raw;
    e.rle = null;
    e.fill = -1;
    this.rawBytes += raw.length;
    return raw;
  }

  private compress(k: number, e: Entry): void {
    const raw = e.raw;
    if (!raw) return;
    const v = raw[0] as number;
    if (runEnd(raw, 1, v) === raw.length) {
      if (v === 0) {
        this.dropEntry(k);
        return;
      }
      this.rawBytes -= raw.length;
      e.raw = null;
      e.fill = v;
      return;
    }
    const rle = rleEncode(raw);
    if (rle.length > raw.length / 2) {
      e.incompressible = true;
      return;
    }
    this.rawBytes -= raw.length;
    e.raw = null;
    e.rle = rle;
  }

  /**
   * Compress least recently used raw tiles until under budget. Tiles in row `protectRow`
   * (the one being painted) and `keep` are left alone so a large fill doesn't thrash.
   */
  private enforceBudget(protectRow = -1, keep = -1): void {
    if (this.rawBytes <= this.maxRawBytes) return;
    const candidates: [number, Entry][] = [];
    for (const [k, e] of this.tiles) {
      if (!e.raw || e.incompressible || k === keep) continue;
      if (Math.floor(k / this.cols) === protectRow) continue;
      candidates.push([k, e]);
    }
    candidates.sort((a, b) => a[1].lastUse - b[1].lastUse);
    for (const [k, e] of candidates) {
      if (this.rawBytes <= this.maxRawBytes * 0.75) break;
      this.compress(k, e);
    }
  }

  private encodeEntry(e: Entry): Uint8Array {
    if (e.raw) return rleEncode(e.raw);
    if (e.fill >= 0) return uniformRle(e.fill, this.tileSize * this.tileSize);
    return e.rle as Uint8Array; // immutable, safe to share
  }

  private dropEntry(k: number): void {
    const e = this.tiles.get(k);
    if (!e) return;
    if (e.raw) this.rawBytes -= e.raw.length;
    this.tiles.delete(k);
    this.contentCache.delete(k);
    this.countCache.delete(k);
    this.thumbCache.delete(k);
    this.boundsCache = undefined;
    this.areaCache = undefined;
  }

  private recordBefore(k: number): void {
    if (!this.recording || this.recording.has(k)) return;
    const e = this.tiles.get(k);
    this.recording.set(k, e ? this.encodeEntry(e) : undefined);
  }

  private markDirty(
    tx: number,
    ty: number,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
  ): void {
    const k = ty * this.cols + tx;
    this.contentCache.delete(k);
    this.countCache.delete(k);
    const th = this.thumbCache.get(k);
    if (th)
      th.dirty = th.dirty
        ? [Math.min(th.dirty[0], minY), Math.max(th.dirty[1], maxY)]
        : [minY, maxY];
    this.boundsCache = undefined;
    this.areaCache = undefined;
    const d = this.pending.get(k);
    if (!d) {
      this.pending.set(k, { tx, ty, minX, minY, maxX, maxY });
      return;
    }
    d.minX = Math.min(d.minX, minX);
    d.minY = Math.min(d.minY, minY);
    d.maxX = Math.max(d.maxX, maxX);
    d.maxY = Math.max(d.maxY, maxY);
  }

  private flushIfIdle(): void {
    if (this.batchDepth > 0) return;
    this.band = -1;
    this.enforceBudget();
    if (this.pending.size === 0) return;
    const dirty = [...this.pending.values()];
    this.pending.clear();
    for (const fn of this.listeners) fn(dirty);
  }
}

/** Non-zero bytes in [from, to), 4 at a time (mask runs are mostly 0 or 255). */
function countNonZero(
  a: Uint8Array,
  from: number,
  to: number,
  words: Uint32Array | null = a.byteOffset % 4 === 0
    ? new Uint32Array(a.buffer, a.byteOffset, a.length >> 2)
    : null,
): number {
  let n = 0;
  let i = from;
  const head = Math.min(to, (from + 3) & ~3);
  for (; i < head; i++) if (a[i]) n++;
  if (words && to - i >= 8) {
    const end = (to & ~3) >> 2;
    for (let j = i >> 2; j < end; j++) {
      const w = words[j] as number;
      if (w === 0) continue;
      if (w === 0xffffffff) n += 4;
      else
        n +=
          +((w & 0xff) !== 0) + +((w & 0xff00) !== 0) + +((w & 0xff0000) !== 0) + +(w >>> 24 !== 0);
    }
    i = end << 2;
  }
  for (; i < to; i++) if (a[i]) n++;
  return n;
}

/**
 * Max-pools a tile down by `factor` so thin strokes stay visible at low zoom.
 * Output is (tileSize / factor)² pixels.
 */
export function downsampleTile(
  tile: Uint8Array,
  tileSize: number,
  factor: number,
  out?: Uint8Array,
  /** Only these output rows [from, to) (the rest of `out` is left as is). Default: all. */
  rows?: readonly [number, number],
): Uint8Array {
  const size = Math.floor(tileSize / factor);
  const res = out ?? new Uint8Array(size * size);
  const [from, to] = rows ?? [0, size];
  // Fast path: read 4 px at a time. Masks are mostly 0 or 255, so whole words skip (0) or
  // finish the block (255).
  if (factor % 4 === 0 && tileSize % 4 === 0 && tile.byteOffset % 4 === 0) {
    const words = new Uint32Array(tile.buffer, tile.byteOffset, tile.length >> 2);
    const wf = factor >> 2;
    const wts = tileSize >> 2;
    for (let oy = Math.max(0, from); oy < Math.min(size, to); oy++) {
      for (let ox = 0; ox < size; ox++) {
        let m = 0;
        block: for (let y = oy * factor; y < (oy + 1) * factor; y++) {
          const row = y * wts + ox * wf;
          for (let i = row; i < row + wf; i++) {
            const w = words[i] as number;
            if (w === 0) continue;
            if (w === 0xffffffff) {
              m = 255;
              break block;
            }
            const b0 = w & 0xff;
            const b1 = (w >>> 8) & 0xff;
            const b2 = (w >>> 16) & 0xff;
            const b3 = w >>> 24;
            const hi = Math.max(b0, b1, b2, b3);
            if (hi > m) {
              m = hi;
              if (m === 255) break block;
            }
          }
        }
        res[oy * size + ox] = m;
      }
    }
    return res;
  }
  for (let oy = Math.max(0, from); oy < Math.min(size, to); oy++) {
    for (let ox = 0; ox < size; ox++) {
      let m = 0;
      for (let y = oy * factor; y < (oy + 1) * factor && m < 255; y++) {
        const row = y * tileSize;
        for (let x = ox * factor; x < (ox + 1) * factor; x++) {
          const v = tile[row + x] as number;
          if (v > m) m = v;
        }
      }
      res[oy * size + ox] = m;
    }
  }
  return res;
}
