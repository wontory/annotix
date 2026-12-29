import { AnnotixError } from '../errors';
import { polygonRowSpans } from '../shape/polygon';
import type { Rect, Size } from '../types';
import { unionRect } from '../utils/rect';
import { rleDecode, rleEncode, rleValueAt, runEnd, wordView } from './rle';

/** Dirty region inside one tile, in tile-local pixels. max is exclusive. */
export interface TileDirty {
  readonly tx: number;
  readonly ty: number;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/**
 * What a recorded edit changed, for your undo stack. Tile states are stored
 * run-length encoded, so a brush stroke over solid areas costs bytes, not megabytes.
 */
export interface MaskPatch {
  readonly tiles: {
    tx: number;
    ty: number;
    before: Uint8Array | undefined;
    after: Uint8Array | undefined;
  }[];
  /** Memory the patch holds, in bytes. */
  readonly bytes: number;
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
  readonly tiles: number;
  /** Tiles held decompressed. */
  readonly rawTiles: number;
  /** Tiles stored as a single value. */
  readonly uniformTiles: number;
  readonly rawBytes: number;
  readonly compressedBytes: number;
}

interface Entry {
  /** Authoritative when set. */
  raw: Uint8Array | null;
  /** RLE bytes, authoritative when raw is null and fill < 0; `NO_RLE` otherwise. */
  rle: Uint8Array;
  /** Every pixel has this value (>= 0), or -1. */
  fill: number;
  lastUse: number;
  /** Compression did not pay off; keep raw until modified. */
  incompressible: boolean;
}

const NO_RLE = new Uint8Array(0);

const now = () => globalThis.performance?.now() ?? Date.now();

/** What a tile held before a move: one value, or RLE bytes when `fill` is -1. */
interface TileSource {
  fill: number;
  rle: Uint8Array;
}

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
  const count = Math.max(0, bottom - top + 1);
  return {
    top,
    lo: new Int32Array(count),
    hi: new Int32Array(count),
    lo2: new Int32Array(count),
    hi2: new Int32Array(count),
  };
}

function uniformRle(value: number, length: number): Uint8Array {
  const out = [value];
  let rest = length;
  while (rest >= 0x80) {
    out.push((rest & 0x7f) | 0x80);
    rest >>>= 7;
  }
  out.push(rest);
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
  readonly columns: number;
  readonly rows: number;
  private readonly tiles = new Map<number, Entry>();
  private readonly listeners = new Set<(dirty: TileDirty[]) => void>();
  private readonly pending = new Map<number, { -readonly [K in keyof TileDirty]: TileDirty[K] }>();
  private recording: Map<number, Uint8Array | undefined> | null = null;
  private batchDepth = 0;
  private rawBytes = 0;
  private readonly maxRawBytes: number;
  private readonly scratch: Uint8Array;
  /** Painted-pixel bounds per tile (null = tile is all zero), filled lazily. */
  private readonly contentCache = new Map<number, Rect | null>();
  private readonly countCache = new Map<number, number>();
  /** Tile thumbnails, with the tile rows [min, max) changed since they were made. */
  private readonly thumbCache = new Map<
    number,
    { values: Uint8Array; dirty: [number, number] | null }
  >();
  private areaCache: number | undefined;
  /** Union of all tiles' content; undefined = stale. */
  private boundsCache: Rect | null | undefined = null;
  /** Tile row currently being painted; protected from budget compression. */
  private band = -1;

  constructor(imageSize: Size, options: MaskDataOptions = {}) {
    this.tileSize = options.tileSize ?? 512;
    this.width = Math.ceil(imageSize.width);
    this.height = Math.ceil(imageSize.height);
    this.columns = Math.ceil(this.width / this.tileSize);
    this.rows = Math.ceil(this.height / this.tileSize);
    this.maxRawBytes = options.maxRawBytes ?? 64 * 1024 * 1024;
    this.scratch = new Uint8Array(this.tileSize * this.tileSize);
  }

  get tileCount(): number {
    return this.tiles.size;
  }

  key(tx: number, ty: number): number {
    return ty * this.columns + tx;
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
    this.enforceBudget(Math.floor(k / this.columns), k);
    return raw;
  }

  /**
   * Reads a tile without keeping it decompressed: returns the live buffer if the tile is hot,
   * otherwise decodes into `out` (or an internal scratch buffer, valid until the next call).
   * Use this to render or export many tiles without blowing the memory budget.
   */
  readTile(tx: number, ty: number, out?: Uint8Array): Uint8Array | undefined {
    const entry = this.tiles.get(this.key(tx, ty));
    if (!entry) return undefined;
    if (entry.raw) return entry.raw;
    const buffer = out ?? this.scratch;
    if (entry.fill >= 0) return buffer.fill(entry.fill);
    return rleDecode(entry.rle, buffer);
  }

  /** The value if every pixel of the tile is the same (cheap to render), else undefined. */
  tileFill(tx: number, ty: number): number | undefined {
    const entry = this.tiles.get(this.key(tx, ty));
    return entry && entry.fill >= 0 ? entry.fill : undefined;
  }

  /** Mask value at an image pixel (0 if empty). Cheap: nothing is decompressed. */
  getValue(x: number, y: number): number {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px < 0 || py < 0 || px >= this.width || py >= this.height) return 0;
    const tileSize = this.tileSize;
    const tx = Math.floor(px / tileSize);
    const ty = Math.floor(py / tileSize);
    const entry = this.tiles.get(this.key(tx, ty));
    if (!entry) return 0;
    const i = (py - ty * tileSize) * tileSize + (px - tx * tileSize);
    if (entry.raw) return entry.raw[i] ?? 0;
    if (entry.fill >= 0) return entry.fill;
    return rleValueAt(entry.rle, i);
  }

  /** Replaces a whole tile (e.g. loading data). Pass undefined to clear it. */
  setTile(tx: number, ty: number, data: Uint8Array | undefined): void {
    const k = this.key(tx, ty);
    this.recordBefore(k);
    this.dropEntry(k);
    if (data) {
      if (data.length !== this.tileSize * this.tileSize)
        throw new AnnotixError(
          'INVALID_ARGUMENT',
          `Expected ${this.tileSize ** 2} values for a tile, got ${data.length}.`,
        );
      this.tiles.set(k, {
        raw: data,
        rle: NO_RLE,
        fill: -1,
        lastUse: now(),
        incompressible: false,
      });
      this.rawBytes += data.length;
    }
    this.markDirty(tx, ty, 0, 0, this.tileSize, this.tileSize);
    this.flushIfIdle();
  }

  /** The tile run-length encoded (see `rleEncode`), e.g. to save it. */
  encodeTile(tx: number, ty: number): Uint8Array | undefined {
    const entry = this.tiles.get(this.key(tx, ty));
    return entry ? this.encodeEntry(entry) : undefined;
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
    for (const k of this.tiles.keys()) fn(k % this.columns, Math.floor(k / this.columns));
  }

  /** Visits every tile's pixels. `data` is only valid during the callback. */
  forEachTile(fn: (tx: number, ty: number, data: Uint8Array) => void): void {
    for (const k of Array.from(this.tiles.keys())) {
      const tx = k % this.columns;
      const ty = Math.floor(k / this.columns);
      const data = this.readTile(tx, ty);
      if (data) fn(tx, ty, data);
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
   * Bounds of all non-zero pixels in image px, or undefined if the mask is empty.
   * Cached per tile, so after an edit only the changed tiles are rescanned.
   */
  getBounds(): Rect | undefined {
    if (this.boundsCache !== undefined) return this.boundsCache ?? undefined;
    let x0 = Number.POSITIVE_INFINITY;
    let y0 = Number.POSITIVE_INFINITY;
    let x1 = Number.NEGATIVE_INFINITY;
    let y1 = Number.NEGATIVE_INFINITY;
    for (const k of this.tiles.keys()) {
      const rect = this.tileContent(k);
      if (!rect) continue;
      x0 = Math.min(x0, rect.x);
      y0 = Math.min(y0, rect.y);
      x1 = Math.max(x1, rect.x + rect.width);
      y1 = Math.max(y1, rect.y + rect.height);
    }
    this.boundsCache = x1 > x0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
    return this.boundsCache ?? undefined;
  }

  /**
   * Number of non-zero pixels. Cached per tile like `getBounds`: while painting only the
   * touched tiles are recounted, so it is cheap enough to show live (e.g. in a label tag).
   */
  area(): number {
    if (this.areaCache !== undefined) return this.areaCache;
    let total = 0;
    for (const k of this.tiles.keys()) {
      let count = this.countCache.get(k);
      if (count === undefined) {
        const tx = k % this.columns;
        const ty = Math.floor(k / this.columns);
        const { width, height } = this.tileBounds(tx, ty);
        const fill = this.tileFill(tx, ty);
        if (fill !== undefined) count = fill > 0 ? width * height : 0;
        else {
          const data = this.readTile(tx, ty);
          count = data ? countTilePixels(data, this.tileSize, width, height) : 0;
        }
        this.countCache.set(k, count);
      }
      total += count;
    }
    this.areaCache = total;
    return total;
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
    const tileSize = this.tileSize;
    const thumbSize = this.thumbSize;
    const factor = tileSize / thumbSize;
    let cached = this.thumbCache.get(k);
    if (!cached) {
      cached = { values: new Uint8Array(thumbSize * thumbSize), dirty: [0, tileSize] };
      this.thumbCache.set(k, cached);
    }
    if (cached.dirty) {
      const fill = this.tileFill(tx, ty);
      if (fill !== undefined) cached.values.fill(fill);
      else {
        // Only the thumbnail rows the edits touched: a brush stroke changes a few.
        const rows = [
          Math.floor(cached.dirty[0] / factor),
          Math.ceil(cached.dirty[1] / factor),
        ] as const;
        const data = this.readTile(tx, ty, this.scratch);
        if (data) downsampleTile(data, tileSize, factor, cached.values, rows);
      }
      cached.dirty = null;
    }
    return cached.values;
  }

  /** Largest value in a tile (0 if empty), from its thumbnail. */
  tileMax(tx: number, ty: number): number {
    const thumb = this.tileThumb(tx, ty);
    if (!thumb) return 0;
    let max = 0;
    for (let i = 0; i < thumb.length; i++) if ((thumb[i] ?? 0) > max) max = thumb[i] ?? 0;
    return max;
  }

  private tileContent(k: number): Rect | null {
    const cached = this.contentCache.get(k);
    if (cached !== undefined) return cached;
    const tx = k % this.columns;
    const ty = Math.floor(k / this.columns);
    const rect = this.tileBounds(tx, ty);
    let box: Rect | null = null;
    const fill = this.tileFill(tx, ty);
    if (fill !== undefined) box = fill > 0 ? rect : null;
    else {
      const data = this.readTile(tx, ty);
      if (!data) return null;
      const tileSize = this.tileSize;
      let minX = tileSize;
      let minY = tileSize;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < rect.height; y++) {
        const row = y * tileSize;
        let a = 0;
        while (a < rect.width && data[row + a] === 0) a++;
        if (a === rect.width) continue;
        let b = rect.width - 1;
        while (data[row + b] === 0) b--;
        if (a < minX) minX = a;
        if (b > maxX) maxX = b;
        if (minY === tileSize) minY = y;
        maxY = y;
      }
      if (maxX >= 0)
        box = {
          x: rect.x + minX,
          y: rect.y + minY,
          width: maxX - minX + 1,
          height: maxY - minY + 1,
        };
    }
    this.contentCache.set(k, box);
    return box;
  }

  /** Calls `listener` with the changed regions after every change. Returns a function that stops it. */
  onChange(listener: (dirty: TileDirty[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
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
    if (this.recording) throw new AnnotixError('INVALID_STATE', 'The mask is already recording.');
    const before = new Map<number, Uint8Array | undefined>();
    this.recording = before;
    return {
      end: () => {
        this.recording = null;
        const tiles: MaskPatch['tiles'] = [];
        let bytes = 0;
        for (const [k, b] of before) {
          const entry = this.tiles.get(k);
          const after = entry ? this.encodeEntry(entry) : undefined;
          bytes += (b?.length ?? 0) + (after?.length ?? 0);
          tiles.push({ tx: k % this.columns, ty: Math.floor(k / this.columns), before: b, after });
        }
        return { tiles, bytes };
      },
    };
  }

  applyPatch(patch: MaskPatch, direction: 'undo' | 'redo'): void {
    this.batch(() => {
      for (const change of patch.tiles)
        this.setEncodedTile(
          change.tx,
          change.ty,
          direction === 'undo' ? change.before : change.after,
        );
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
    const tileSize = this.tileSize;
    // Snapshot sources first: the destination overwrites them.
    const sources = new Map<number, TileSource>();
    for (const [k, entry] of this.tiles)
      sources.set(
        k,
        entry.fill >= 0
          ? { fill: entry.fill, rle: NO_RLE }
          : { fill: -1, rle: this.encodeEntry(entry) },
      );
    const dest = new Set<number>();
    for (const k of sources.keys()) {
      const x0 = (k % this.columns) * tileSize + ox;
      const y0 = Math.floor(k / this.columns) * tileSize + oy;
      for (
        let ty = Math.floor(y0 / tileSize);
        ty <= Math.floor((y0 + tileSize - 1) / tileSize);
        ty++
      ) {
        for (
          let tx = Math.floor(x0 / tileSize);
          tx <= Math.floor((x0 + tileSize - 1) / tileSize);
          tx++
        )
          if (tx >= 0 && ty >= 0 && tx < this.columns && ty < this.rows)
            dest.add(ty * this.columns + tx);
      }
    }
    const decoded = new Uint8Array(tileSize * tileSize);
    this.batch(() => {
      for (const k of sources.keys())
        if (!dest.has(k)) this.setTile(k % this.columns, Math.floor(k / this.columns), undefined);
      for (const k of dest) {
        const tx = k % this.columns;
        const ty = Math.floor(k / this.columns);
        // Destination tile in source coordinates.
        const sx0 = tx * tileSize - ox;
        const sy0 = ty * tileSize - oy;
        // Up to 4 source tiles overlap it. Pixels outside the image must stay empty.
        const validW = Math.min(tileSize, this.width - tx * tileSize);
        const validH = Math.min(tileSize, this.height - ty * tileSize);
        const pieces: {
          source: TileSource | undefined;
          x: number;
          y: number;
          width: number;
          height: number;
          sx: number;
          sy: number;
        }[] = [];
        for (
          let sty = Math.floor(sy0 / tileSize);
          sty <= Math.floor((sy0 + tileSize - 1) / tileSize);
          sty++
        ) {
          for (
            let stx = Math.floor(sx0 / tileSize);
            stx <= Math.floor((sx0 + tileSize - 1) / tileSize);
            stx++
          ) {
            const ax = Math.max(sx0, stx * tileSize);
            const ay = Math.max(sy0, sty * tileSize);
            const bx = Math.min(sx0 + validW, (stx + 1) * tileSize);
            const by = Math.min(sy0 + validH, (sty + 1) * tileSize);
            if (ax >= bx || ay >= by) continue;
            const inGrid = stx >= 0 && sty >= 0 && stx < this.columns && sty < this.rows;
            pieces.push({
              source: inGrid ? sources.get(sty * this.columns + stx) : undefined,
              x: ax - sx0,
              y: ay - sy0,
              width: bx - ax,
              height: by - ay,
              sx: ax - stx * tileSize,
              sy: ay - sty * tileSize,
            });
          }
        }
        // Whole (valid) tile covered by one uniform value → keep it uniform.
        const full = validW === tileSize && validH === tileSize;
        const uniform = pieces[0]?.source?.fill ?? (pieces[0]?.source ? -1 : 0);
        if (
          full &&
          uniform >= 0 &&
          pieces.every((piece) => (piece.source ? piece.source.fill : 0) === uniform)
        ) {
          if (uniform === 0) this.setTile(tx, ty, undefined);
          else this.setUniform(tx, ty, uniform);
          continue;
        }
        const out = new Uint8Array(tileSize * tileSize);
        let any = false;
        for (const piece of pieces) {
          if (!piece.source || piece.source.fill === 0) continue;
          any = true;
          if (piece.source.fill > 0) {
            for (let row = 0; row < piece.height; row++)
              out.fill(
                piece.source.fill,
                (piece.y + row) * tileSize + piece.x,
                (piece.y + row) * tileSize + piece.x + piece.width,
              );
            continue;
          }
          rleDecode(piece.source.rle, decoded);
          for (let row = 0; row < piece.height; row++) {
            const from = (piece.sy + row) * tileSize + piece.sx;
            out.set(
              decoded.subarray(from, from + piece.width),
              (piece.y + row) * tileSize + piece.x,
            );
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
        this.setTile(k % this.columns, Math.floor(k / this.columns), undefined);
    });
  }

  /**
   * Compresses decompressed tiles not used for `idleMs` (default 2000). The renderer calls
   * this periodically; call it yourself after big programmatic edits if you like.
   * `budgetMs` stops early (after at least one tile) so a frame is not held up; returns
   * whether idle tiles are left.
   */
  compact(idleMs = 2000, budgetMs = Number.POSITIVE_INFINITY): boolean {
    const start = now();
    const cutoff = start - idleMs;
    let done = 0;
    for (const [k, entry] of this.tiles) {
      if (!entry.raw || entry.incompressible || entry.lastUse > cutoff) continue;
      if (done > 0 && now() - start > budgetMs) return true;
      this.compress(k, entry);
      done++;
    }
    return false;
  }

  memory(): MaskMemoryStats {
    let rawTiles = 0;
    let uniformTiles = 0;
    let compressedBytes = 0;
    for (const entry of this.tiles.values()) {
      if (entry.raw) rawTiles++;
      else if (entry.fill >= 0) uniformTiles++;
      else compressedBytes += entry.rle.length;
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
    const radiusSq = radius * radius;
    const covered = this.fillCoveredTiles(
      cx - radius,
      cy - radius,
      cx + radius,
      cy + radius,
      (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= radiusSq,
      value,
    );
    const y0 = Math.max(0, Math.floor(cy - radius));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + radius));
    const rows = spanRows(y0, y1);
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      if (dy * dy > radiusSq) continue;
      const half = Math.sqrt(radiusSq - dy * dy);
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
    const length = Math.hypot(dx, dy);
    if (length < 1e-6) {
      if (!options.continued) this.paintCircle(x0, y0, radius, value);
      return;
    }
    const continued = options.continued === true;
    const bounds = this.boundsCache;
    const area = this.areaCache;
    const radiusSq = radius * radius;
    const covered = this.fillCoveredTiles(
      Math.min(x0, x1) - radius,
      Math.min(y0, y1) - radius,
      Math.max(x0, x1) + radius,
      Math.max(y0, y1) + radius,
      (x, y) => {
        const position = Math.max(
          0,
          Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (length * length)),
        );
        return (x - x0 - position * dx) ** 2 + (y - y0 - position * dy) ** 2 <= radiusSq;
      },
      value,
    );
    const nx = (-dy / length) * radius;
    const ny = (dx / length) * radius;
    const quad = [x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny];
    const top = Math.max(0, Math.floor(Math.min(y0, y1) - radius));
    const bottom = Math.min(this.height - 1, Math.ceil(Math.max(y0, y1) + radius));
    const rows = spanRows(top, bottom);
    for (let y = top; y <= bottom; y++) {
      const py = y + 0.5;
      let lo = Number.POSITIVE_INFINITY;
      let hi = Number.NEGATIVE_INFINITY;
      for (const [cx, cy] of [
        [x0, y0],
        [x1, y1],
      ] as const) {
        const distance = py - cy;
        if (distance * distance <= radiusSq) {
          const half = Math.sqrt(radiusSq - distance * distance);
          lo = Math.min(lo, cx - half);
          hi = Math.max(hi, cx + half);
        }
      }
      // Convex quad row span.
      for (let i = 0; i < 4; i++) {
        const ax = quad[i * 2] ?? 0;
        const ay = quad[i * 2 + 1] ?? 0;
        const bx = quad[((i + 1) % 4) * 2] ?? 0;
        const by = quad[((i + 1) % 4) * 2 + 1] ?? 0;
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
      if (continued && d0 * d0 <= radiusSq) {
        const half = Math.sqrt(radiusSq - d0 * d0);
        const capStart = Math.ceil(x0 - half - 0.5);
        const capEnd = Math.floor(x0 + half - 0.5) + 1;
        rows.lo[i] = a;
        rows.hi[i] = Math.min(b, capStart);
        rows.lo2[i] = Math.max(a, capEnd);
        rows.hi2[i] = b;
      } else {
        rows.lo[i] = a;
        rows.hi[i] = b;
      }
    }
    this.keepArea(area, covered + this.paintRows(rows, value, bounds));
    this.flushIfIdle();
  }

  /** Scanline fill with the Annotix fill rule (nonzero outer ring minus holes). Rings are flat arrays. */
  paintPolygon(rings: readonly (readonly number[])[], value = 255): void {
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const ring of rings) {
      for (let i = 1; i < ring.length; i += 2) {
        minY = Math.min(minY, ring[i] ?? 0);
        maxY = Math.max(maxY, ring[i] ?? 0);
      }
    }
    if (!Number.isFinite(minY)) return;
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(this.height - 1, Math.ceil(maxY));
    const tileSize = this.tileSize;
    // Work one tile row (band) at a time: tiles the polygon covers completely are set to a
    // single value without touching pixels; only the remaining spans are written.
    for (let bandY = Math.floor(y0 / tileSize) * tileSize; bandY <= y1; bandY += tileSize) {
      const ty = bandY / tileSize;
      const by0 = Math.max(y0, bandY);
      const by1 = Math.min(y1, bandY + tileSize - 1);
      const bandRows = Math.min(tileSize, this.height - bandY);
      const rowSpans: number[][] = [];
      const full = new Map<number, number>();
      for (let y = by0; y <= by1; y++) {
        const xs = polygonRowSpans(rings, y + 0.5);
        const spans: number[] = [];
        for (let i = 0; i + 1 < xs.length; i += 2) {
          const a = Math.max(0, Math.ceil((xs[i] ?? 0) - 0.5));
          const b = Math.min(this.width, Math.ceil((xs[i + 1] ?? 0) - 0.5));
          if (a >= b) continue;
          spans.push(a, b);
          for (
            let tx = Math.ceil(a / tileSize);
            tx < this.columns && Math.min((tx + 1) * tileSize, this.width) <= b;
            tx++
          ) {
            full.set(tx, (full.get(tx) ?? 0) + 1);
          }
        }
        rowSpans.push(spans);
      }
      for (const [tx, rows] of full) if (rows === bandRows) this.setUniform(tx, ty, value);
      for (const [line, spans] of rowSpans.entries()) {
        for (let i = 0; i < spans.length; i += 2) {
          this.writeSpan(by0 + line, spans[i] ?? 0, spans[i + 1] ?? 0, value);
        }
      }
    }
    this.flushIfIdle();
  }

  /**
   * Copies the pixels of an image rect into a row-major buffer of `width × height` bytes
   * (outside the mask reads 0). For exports and model inputs; tiles are not kept decompressed.
   */
  readRegion(rect: Rect, out?: Uint8Array): Uint8Array {
    const x0 = Math.floor(rect.x);
    const y0 = Math.floor(rect.y);
    const width = Math.max(0, Math.round(rect.width));
    const height = Math.max(0, Math.round(rect.height));
    const buffer = out ?? new Uint8Array(width * height);
    if (out) buffer.fill(0, 0, width * height);
    const tileSize = this.tileSize;
    const cx0 = Math.max(0, x0);
    const cy0 = Math.max(0, y0);
    const cx1 = Math.min(this.width, x0 + width);
    const cy1 = Math.min(this.height, y0 + height);
    if (cx1 <= cx0 || cy1 <= cy0) return buffer;
    for (let ty = Math.floor(cy0 / tileSize); ty <= Math.floor((cy1 - 1) / tileSize); ty++) {
      for (let tx = Math.floor(cx0 / tileSize); tx <= Math.floor((cx1 - 1) / tileSize); tx++) {
        if (!this.hasTile(tx, ty)) continue;
        const ax = Math.max(cx0, tx * tileSize);
        const bx = Math.min(cx1, (tx + 1) * tileSize);
        const ay = Math.max(cy0, ty * tileSize);
        const by = Math.min(cy1, (ty + 1) * tileSize);
        const fill = this.tileFill(tx, ty);
        if (fill !== undefined) {
          for (let y = ay; y < by; y++)
            buffer.fill(fill, (y - y0) * width + ax - x0, (y - y0) * width + bx - x0);
          continue;
        }
        const data = this.readTile(tx, ty);
        if (!data) continue;
        for (let y = ay; y < by; y++) {
          const source = (y - ty * tileSize) * tileSize - tx * tileSize;
          buffer.set(data.subarray(source + ax, source + bx), (y - y0) * width + ax - x0);
        }
      }
    }
    return buffer;
  }

  /**
   * Writes a row-major `width × height` buffer into an image rect (clipped to the mask), e.g. a
   * model's output or an imported mask. Equal runs are written as spans, so large flat areas
   * stay cheap. `skipZero` paints only the non-zero pixels (merge instead of replace).
   * Recorded like any paint (undoable with `record()`).
   */
  writeRegion(rect: Rect, data: ArrayLike<number>, options: { skipZero?: boolean } = {}): void {
    const x0 = Math.floor(rect.x);
    const y0 = Math.floor(rect.y);
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    for (let line = 0; line < height; line++) {
      const y = y0 + line;
      if (y < 0 || y >= this.height) continue;
      const row = line * width;
      let i = 0;
      while (i < width) {
        const value = data[row + i] ?? 0;
        let j = i + 1;
        while (j < width && data[row + j] === value) j++;
        if (!(options.skipZero && value === 0)) this.writeSpan(y, x0 + i, x0 + j, value);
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
    const rowCount = lo.length;
    let x0 = Number.POSITIVE_INFINITY;
    let x1 = Number.NEGATIVE_INFINITY;
    let y0 = -1;
    let y1 = -1;
    for (const [lower, upper] of [
      [lo, hi],
      [lo2, hi2],
    ] as const) {
      for (let i = 0; i < rowCount; i++) {
        const a = Math.max(0, lower[i] ?? 0);
        const b = Math.min(this.width, upper[i] ?? 0);
        lower[i] = a;
        upper[i] = b;
        if (a >= b) continue;
        if (a < x0) x0 = a;
        if (b > x1) x1 = b;
        if (y0 < 0 || top + i < y0) y0 = top + i;
        if (top + i + 1 > y1) y1 = top + i + 1;
      }
    }
    if (y0 < 0) return 0;
    const tileSize = this.tileSize;
    let delta = 0;
    for (let ty = Math.floor(y0 / tileSize); ty <= Math.floor((y1 - 1) / tileSize); ty++) {
      const rowFrom = Math.max(y0, ty * tileSize);
      const rowTo = Math.min(y1, (ty + 1) * tileSize);
      if (ty !== this.band) {
        this.band = ty;
        this.enforceBudget(ty);
      }
      for (let tx = Math.floor(x0 / tileSize); tx <= Math.floor((x1 - 1) / tileSize); tx++) {
        const k = ty * this.columns + tx;
        const entry = this.tiles.get(k);
        if (!entry && value === 0) continue;
        if (entry && entry.fill === value) continue;
        const tileLeft = tx * tileSize;
        const tileRight = tileLeft + tileSize;
        let tile: Uint8Array | null = null;
        let words: Uint32Array | undefined;
        // Painting 255 only raises pixels: keep an up-to-date thumbnail current in place.
        const thumbSize = this.thumbSize;
        let thumb = value === 255 ? this.thumbCache.get(k) : undefined;
        let keepThumb = thumb !== undefined && !thumb.dirty;
        const thumbFactor = tileSize / thumbSize;
        // Painted pixels in the tile, kept current span by span (NaN: unknown, recount later).
        let count = entry ? (this.countCache.get(k) ?? Number.NaN) : 0;
        const before = count;
        let minX = tileSize;
        let maxX = 0;
        let minY = tileSize;
        let maxY = 0;
        for (let y = rowFrom; y < rowTo; y++) {
          for (let part = 0; part < 2; part++) {
            const a = Math.max((part ? lo2 : lo)[y - top] ?? 0, tileLeft);
            const b = Math.min((part ? hi2 : hi)[y - top] ?? 0, tileRight);
            if (a >= b) continue;
            if (!tile) {
              this.recordBefore(k);
              if (!entry) {
                tile = new Uint8Array(tileSize * tileSize);
                this.tiles.set(k, {
                  raw: tile,
                  rle: NO_RLE,
                  fill: -1,
                  lastUse: now(),
                  incompressible: false,
                });
                this.rawBytes += tile.length;
                if (value === 255) {
                  // A new tile starts empty, so does its thumbnail.
                  thumb = { values: new Uint8Array(thumbSize * thumbSize), dirty: null };
                  this.thumbCache.set(k, thumb);
                  keepThumb = true;
                }
              } else {
                tile = this.hot(k);
                entry.incompressible = false;
              }
            }
            const ly = y - ty * tileSize;
            const from = ly * tileSize + a - tileLeft;
            const to = ly * tileSize + b - tileLeft;
            if (!Number.isNaN(count)) {
              words ??= wordView(tile);
              count += (value !== 0 ? to - from : 0) - countNonZero(tile, from, to, words);
            }
            tile.fill(value, from, to);
            if (keepThumb && thumb) {
              const { values: texels } = thumb;
              const row = Math.floor(ly / thumbFactor) * thumbSize;
              texels.fill(
                255,
                row + Math.floor((a - tileLeft) / thumbFactor),
                row + Math.floor((b - tileLeft - 1) / thumbFactor) + 1,
              );
            }
            if (a - tileLeft < minX) minX = a - tileLeft;
            if (b - tileLeft > maxX) maxX = b - tileLeft;
            if (ly < minY) minY = ly;
            maxY = ly + 1;
          }
        }
        if (tile) {
          this.markDirty(tx, ty, minX, minY, maxX, maxY);
          if (keepThumb && thumb) thumb.dirty = null;
          if (!Number.isNaN(count)) this.countCache.set(k, count);
          delta += count - before;
        }
      }
    }
    if (value !== 0 && bounds !== undefined) {
      const region = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
      this.boundsCache = bounds ? unionRect(bounds, region) : region;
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
    const tileSize = this.tileSize;
    // Only worth it when the shape spans at least one full tile.
    if (maxX - minX < tileSize || maxY - minY < tileSize) return 0;
    let delta = 0;
    const tx0 = Math.max(0, Math.floor(minX / tileSize));
    const ty0 = Math.max(0, Math.floor(minY / tileSize));
    const tx1 = Math.min(this.columns - 1, Math.floor(maxX / tileSize));
    const ty1 = Math.min(this.rows - 1, Math.floor(maxY / tileSize));
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const bounds = this.tileBounds(tx, ty);
        // A uniform tile is drawn full size: leave the image's ragged edge tiles to the spans.
        if (bounds.width < tileSize || bounds.height < tileSize) continue;
        const left = bounds.x + 0.5;
        const top = bounds.y + 0.5;
        const right = bounds.x + bounds.width - 0.5;
        const bottom = bounds.y + bounds.height - 0.5;
        if (
          inside(left, top) &&
          inside(right, top) &&
          inside(left, bottom) &&
          inside(right, bottom)
        )
          delta += this.setUniform(tx, ty, value);
      }
    }
    return delta;
  }

  /**
   * Sets a whole tile to one value without allocating pixels. Returns the change in painted
   * pixels, NaN if the tile's old count was not known.
   */
  private setUniform(tx: number, ty: number, value: number): number {
    const k = this.key(tx, ty);
    const entry = this.tiles.get(k);
    if ((!entry && value === 0) || entry?.fill === value) return 0;
    const before = entry ? (this.countCache.get(k) ?? Number.NaN) : 0;
    this.recordBefore(k);
    this.dropEntry(k);
    if (value !== 0)
      this.tiles.set(k, {
        raw: null,
        rle: NO_RLE,
        fill: value,
        lastUse: now(),
        incompressible: false,
      });
    this.markDirty(tx, ty, 0, 0, this.tileSize, this.tileSize);
    const bounds = this.tileBounds(tx, ty);
    const after = value !== 0 ? bounds.width * bounds.height : 0;
    if (value !== 0) this.countCache.set(k, after);
    return after - before;
  }

  /** Writes [x0, x1) on row y. */
  private writeSpan(y: number, x0: number, x1: number, value: number): void {
    const a = Math.max(0, x0);
    const b = Math.min(this.width, x1);
    if (a >= b || y < 0 || y >= this.height) return;
    const tileSize = this.tileSize;
    const ty = Math.floor(y / tileSize);
    if (ty !== this.band) {
      this.band = ty;
      this.enforceBudget(ty);
    }
    const ly = y - ty * tileSize;
    for (let tx = Math.floor(a / tileSize); tx <= Math.floor((b - 1) / tileSize); tx++) {
      const k = ty * this.columns + tx;
      const entry = this.tiles.get(k);
      // Nothing would change: skip without decompressing.
      if (!entry && value === 0) continue;
      if (entry && entry.fill === value) continue;
      this.recordBefore(k);
      let tile: Uint8Array;
      if (!entry) {
        tile = new Uint8Array(tileSize * tileSize);
        this.tiles.set(k, {
          raw: tile,
          rle: NO_RLE,
          fill: -1,
          lastUse: now(),
          incompressible: false,
        });
        this.rawBytes += tile.length;
      } else {
        tile = this.hot(k);
        entry.incompressible = false;
      }
      const fromX = Math.max(a, tx * tileSize) - tx * tileSize;
      const toX = Math.min(b, (tx + 1) * tileSize) - tx * tileSize;
      tile.fill(value, ly * tileSize + fromX, ly * tileSize + toX);
      this.markDirty(tx, ty, fromX, ly, toX, ly + 1);
    }
  }

  /** Makes the tile's raw buffer authoritative and returns it. */
  private hot(k: number): Uint8Array {
    const entry = this.tiles.get(k);
    if (!entry) throw new AnnotixError('NOT_FOUND', 'The mask has no tile here.');
    entry.lastUse = now();
    if (entry.raw) return entry.raw;
    const raw = new Uint8Array(this.tileSize * this.tileSize);
    if (entry.fill >= 0) raw.fill(entry.fill);
    else rleDecode(entry.rle, raw);
    entry.raw = raw;
    entry.rle = NO_RLE;
    entry.fill = -1;
    this.rawBytes += raw.length;
    return raw;
  }

  private compress(k: number, entry: Entry): void {
    const raw = entry.raw;
    if (!raw) return;
    const value = raw[0] ?? 0;
    if (runEnd(raw, 1, value) === raw.length) {
      if (value === 0) {
        this.dropEntry(k);
        return;
      }
      this.rawBytes -= raw.length;
      entry.raw = null;
      entry.fill = value;
      return;
    }
    const rle = rleEncode(raw);
    if (rle.length > raw.length / 2) {
      entry.incompressible = true;
      return;
    }
    this.rawBytes -= raw.length;
    entry.raw = null;
    entry.rle = rle;
  }

  /**
   * Compresses least recently used raw tiles until under budget. Tiles in row `protectRow`
   * (the one being painted) and `keep` are left alone so a large fill does not thrash.
   */
  private enforceBudget(protectRow = -1, keep = -1): void {
    if (this.rawBytes <= this.maxRawBytes) return;
    const candidates: [number, Entry][] = [];
    for (const [k, entry] of this.tiles) {
      if (!entry.raw || entry.incompressible || k === keep) continue;
      if (Math.floor(k / this.columns) === protectRow) continue;
      candidates.push([k, entry]);
    }
    candidates.sort((a, b) => a[1].lastUse - b[1].lastUse);
    for (const [k, entry] of candidates) {
      if (this.rawBytes <= this.maxRawBytes * 0.75) break;
      this.compress(k, entry);
    }
  }

  private encodeEntry(entry: Entry): Uint8Array {
    if (entry.raw) return rleEncode(entry.raw);
    if (entry.fill >= 0) return uniformRle(entry.fill, this.tileSize * this.tileSize);
    return entry.rle; // immutable, safe to share
  }

  private dropEntry(k: number): void {
    const entry = this.tiles.get(k);
    if (!entry) return;
    if (entry.raw) this.rawBytes -= entry.raw.length;
    this.tiles.delete(k);
    this.contentCache.delete(k);
    this.countCache.delete(k);
    this.thumbCache.delete(k);
    this.boundsCache = undefined;
    this.areaCache = undefined;
  }

  private recordBefore(k: number): void {
    if (!this.recording || this.recording.has(k)) return;
    const entry = this.tiles.get(k);
    this.recording.set(k, entry ? this.encodeEntry(entry) : undefined);
  }

  private markDirty(
    tx: number,
    ty: number,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
  ): void {
    const k = ty * this.columns + tx;
    this.contentCache.delete(k);
    this.countCache.delete(k);
    const thumb = this.thumbCache.get(k);
    if (thumb)
      thumb.dirty = thumb.dirty
        ? [Math.min(thumb.dirty[0], minY), Math.max(thumb.dirty[1], maxY)]
        : [minY, maxY];
    this.boundsCache = undefined;
    this.areaCache = undefined;
    const dirty = this.pending.get(k);
    if (!dirty) {
      this.pending.set(k, { tx, ty, minX, minY, maxX, maxY });
      return;
    }
    dirty.minX = Math.min(dirty.minX, minX);
    dirty.minY = Math.min(dirty.minY, minY);
    dirty.maxX = Math.max(dirty.maxX, maxX);
    dirty.maxY = Math.max(dirty.maxY, maxY);
  }

  private flushIfIdle(): void {
    if (this.batchDepth > 0) return;
    this.band = -1;
    this.enforceBudget();
    if (this.pending.size === 0) return;
    const dirty = [...this.pending.values()];
    this.pending.clear();
    for (const listener of this.listeners) listener(dirty);
  }
}

/** Non-zero pixels of a tile inside the image: the padding of an edge tile does not count. */
function countTilePixels(
  data: Uint8Array,
  tileSize: number,
  width: number,
  height: number,
): number {
  if (width === tileSize) return countNonZero(data, 0, height * tileSize);
  const words = wordView(data);
  let count = 0;
  for (let y = 0; y < height; y++)
    count += countNonZero(data, y * tileSize, y * tileSize + width, words);
  return count;
}

/** Non-zero bytes in [from, to), 4 at a time (mask runs are mostly 0 or 255). */
function countNonZero(
  data: Uint8Array,
  from: number,
  to: number,
  words: Uint32Array | undefined = wordView(data),
): number {
  let count = 0;
  let i = from;
  const head = Math.min(to, (from + 3) & ~3);
  for (; i < head; i++) if (data[i]) count++;
  if (words && to - i >= 8) {
    const end = (to & ~3) >> 2;
    for (let j = i >> 2; j < end; j++) {
      const word = words[j] ?? 0;
      if (word === 0) continue;
      if (word === 0xffffffff) count += 4;
      else
        count +=
          +((word & 0xff) !== 0) +
          +((word & 0xff00) !== 0) +
          +((word & 0xff0000) !== 0) +
          +(word >>> 24 !== 0);
    }
    i = end << 2;
  }
  for (; i < to; i++) if (data[i]) count++;
  return count;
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
  /** Only these output rows [from, to) (the rest of `out` is left as is). Default all. */
  rows?: readonly [number, number],
): Uint8Array {
  const size = Math.floor(tileSize / factor);
  const result = out ?? new Uint8Array(size * size);
  const [from, to] = rows ?? [0, size];
  // Fast path: read 4 px at a time. Masks are mostly 0 or 255, so whole words skip (0) or
  // finish the block (255).
  if (factor % 4 === 0 && tileSize % 4 === 0 && tile.byteOffset % 4 === 0) {
    const words = new Uint32Array(tile.buffer, tile.byteOffset, tile.length >> 2);
    const blockWords = factor >> 2;
    const rowWords = tileSize >> 2;
    for (let oy = Math.max(0, from); oy < Math.min(size, to); oy++) {
      for (let ox = 0; ox < size; ox++) {
        let max = 0;
        block: for (let y = oy * factor; y < (oy + 1) * factor; y++) {
          const row = y * rowWords + ox * blockWords;
          for (let i = row; i < row + blockWords; i++) {
            const word = words[i] ?? 0;
            if (word === 0) continue;
            if (word === 0xffffffff) {
              max = 255;
              break block;
            }
            const b0 = word & 0xff;
            const b1 = (word >>> 8) & 0xff;
            const b2 = (word >>> 16) & 0xff;
            const b3 = word >>> 24;
            const hi = Math.max(b0, b1, b2, b3);
            if (hi > max) {
              max = hi;
              if (max === 255) break block;
            }
          }
        }
        result[oy * size + ox] = max;
      }
    }
    return result;
  }
  for (let oy = Math.max(0, from); oy < Math.min(size, to); oy++) {
    for (let ox = 0; ox < size; ox++) {
      let max = 0;
      for (let y = oy * factor; y < (oy + 1) * factor && max < 255; y++) {
        const row = y * tileSize;
        for (let x = ox * factor; x < (ox + 1) * factor; x++) {
          const value = tile[row + x] ?? 0;
          if (value > max) max = value;
        }
      }
      result[oy * size + ox] = max;
    }
  }
  return result;
}
