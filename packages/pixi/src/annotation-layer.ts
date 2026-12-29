import { AnnotixError, intersects, SpatialIndex, unionRect } from '@annotix/core';
import type { Annotation, Rect } from '@annotix/core';
import { Container, Graphics, Mesh } from 'pixi.js';

import { destroyBuiltMesh, MeshBuilder, packColor } from './mesh-builder';
import type { BuiltMesh } from './mesh-builder';
import { buildDot, DOT_PX } from './shapes';
import type { DrawContext, ShapeRenderer } from './shapes';
import { resolveStyle } from './style';
import type { AnnotationState, StyleFunction } from './style';

/**
 * A chunk's drawing: meshes for shapes with a `build` (the built-ins) and for dots,
 * Graphics for the others.
 */
type Part = Graphics | BuiltMesh;

/** Vertices per built mesh. */
const MESH_PART_VERTS = 65_536;

function destroyParts(parts: Part[]): void {
  for (const part of parts) {
    if (part instanceof Mesh) destroyBuiltMesh(part);
    else part.destroy();
  }
}

/**
 * A chunk's cell in its level. Small integers (a V8 Smi, no string building or hashing) for
 * the usual case; a string for zIndex bands and cells beyond ±16,384.
 */
type ChunkKey = number | string;
const CELL_RANGE = 16_384;

function cellKey(cx: number, cy: number, zIndex: number): ChunkKey {
  if (zIndex === 0 && cx >= -CELL_RANGE && cx < CELL_RANGE && cy >= -CELL_RANGE && cy < CELL_RANGE)
    return ((cy + CELL_RANGE) << 15) | (cx + CELL_RANGE);
  return `${zIndex}|${cx},${cy}`;
}

/** One context is reused for every shape of a frame, with its state swapped. */
type MutableContext = { -readonly [K in keyof DrawContext]: DrawContext[K] };

interface Build {
  bucket: number;
  ids: string[];
  next: number;
  parts: Part[];
  graphics: Graphics | null;
  graphicsCost: number;
  /** Collects triangles of shapes that can `build` (flushed into a Mesh part). */
  mesh: MeshBuilder | null;
  /** Only the zoom bucket changed: hold the result and swap it in together with its neighbors. */
  deferSwap: boolean;
  /** A Graphics part or a dashed stroke was made: it is laid out for this zoom. */
  baked: boolean;
}

/**
 * Finished geometry. Meshes size strokes and points on the GPU, so a mesh-only result
 * (`zoomFree`) stays right when zooming out; it is rebuilt only for more detail zooming in.
 */
interface Built {
  bucket: number;
  parts: Part[];
  zoomFree: boolean;
}

/** Whether geometry built for `built` still serves zoom bucket `bucket`. */
const serves = (built: Built | null, bucket: number): boolean =>
  built !== null && (built.bucket === bucket || (built.zoomFree && built.bucket > bucket));

interface Chunk {
  /** Stacking band (annotation zIndex). */
  zIndex: number;
  key: ChunkKey;
  ids: Set<string>;
  content: { -readonly [K in keyof Rect]: Rect[K] } | null;
  contentDirty: boolean;
  /** Membership or style changed since `built` was made. */
  dirty: boolean;
  built: Built | null;
  building: Build | null;
  /** Finished zoom rebuild waiting for the rest of the view, so chunks do not pop in one by one. */
  ready: Built | null;
  lastUsed: number;
  shown: boolean;
}

interface Level {
  cell: number;
  chunks: Map<ChunkKey, Chunk>;
  /** Records still to sort into this level's cells (a new level fills over a few frames). */
  filling: IterableIterator<AnnotationRecord> | null;
}

/** Time per frame for sorting records into a new level's cells, ms. */
const FILL_MS = 6;

interface AnnotationRecord {
  annotation: Annotation;
  bounds: Rect;
  cost: number;
  /** True while the annotation lives in chunks (false while active). */
  chunked: boolean;
  /** Cell key per populated level. */
  cells: (ChunkKey | undefined)[];
  active: { graphics: Graphics; until: number; dirty: boolean } | null;
}

export interface AnnotationLayerOptions {
  /** Level-0 cell edge in image px. */
  chunkSize: number;
  /** Approximate vertices rebuilt per frame. */
  rebuildBudget: number;
  /** How long an updated annotation stays in its own Graphics before merging back into its chunk. */
  activeMs: number;
  /** Screen px a chunk cell should roughly cover. Default 1024. */
  targetChunkPx?: number;
  /** Vertices per Graphics object inside a chunk. Default 4,000. */
  partBudget?: number;
  /**
   * Tessellates a finished part now. PixiJS otherwise does it lazily on the first render it is
   * visible in, which for a zoom rebuild is the frame all chunks swap in together.
   */
  prepare?: (graphics: Graphics) => void;
  /** Time for rebuilds per frame, ms, on top of `rebuildBudget`. Default 8. */
  buildMs?: number;
  /** Built geometry of unused levels is freed after this many ms. Default 8,000. */
  evictMs?: number;
  /** Zoom-dependent rebuilds wait until the scale has been still this long. Default 150. */
  settleMs?: number;
}

export interface LayerStats {
  readonly annotations: number;
  readonly level: number;
  readonly chunks: number;
  readonly visibleChunks: number;
  readonly drawObjects: number;
  readonly rebuiltChunks: number;
  readonly pendingChunks: number;
  readonly active: number;
}

const EMPTY_STATE: AnnotationState = Object.freeze({});
const MAX_LEVEL = 16;

/**
 * Draws the annotations: groups shapes into chunks, rebuilds what changed and answers hit tests.
 *
 * Annotations are drawn in spatial chunks, organized as a quadtree of levels:
 * level 0 cells are `chunkSize` image px, level k cells are `chunkSize · 2^k`.
 * The level is picked so a cell is roughly `targetChunkPx` screen px, which keeps the
 * number of draw objects small at every zoom (a 200K² slide zoomed out is a handful of
 * Graphics, not thousands).
 *
 * Chunks are rebuilt into a back buffer over several frames (within a vertex budget)
 * and swapped in when complete, so zooming never shows half-built chunks.
 */
export class AnnotationLayer {
  readonly container = new Container({ label: 'annotix:annotations' });
  readonly index = new SpatialIndex();
  private readonly chunkLayer = new Container({ label: 'annotix:chunks' });
  private readonly bands = new Map<number, Container>();
  private readonly activeLayer = new Container({ label: 'annotix:active' });
  private readonly highlightLayer = new Container({ label: 'annotix:highlights' });
  private readonly records = new Map<string, AnnotationRecord>();
  private levels: (Level | undefined)[] = [];
  private shown = new Set<Chunk>();
  private readonly actives = new Set<AnnotationRecord>();
  private readonly states = new Map<string, AnnotationState>();
  private readonly highlights = new Map<string, { graphics: Graphics; dirty: boolean }>();
  private styleFn: StyleFunction;
  private lastBucket = Number.NaN;
  private lastScale = Number.NaN;
  private lastScaleChange = 0;
  /** Bucket the chunks are (re)built for. Only follows the zoom once it has settled. */
  private settledBucket = Number.NaN;
  private targetLevel = -1;
  private displayLevel = -1;
  private lastEvict = 0;
  /** Largest annotation side ever seen (image px). Only grows until clear(); used to skip pointless queries. */
  maxDimension = 0;
  stats: LayerStats = {
    annotations: 0,
    level: 0,
    chunks: 0,
    visibleChunks: 0,
    drawObjects: 0,
    rebuiltChunks: 0,
    pendingChunks: 0,
    active: 0,
  };

  constructor(
    private readonly shapes: Map<string, ShapeRenderer>,
    style: StyleFunction,
    private readonly options: AnnotationLayerOptions,
  ) {
    this.styleFn = style;
    this.container.addChild(this.chunkLayer, this.activeLayer, this.highlightLayer);
  }

  get(id: string): Annotation | undefined {
    return this.records.get(id)?.annotation;
  }

  forEach(fn: (annotation: Annotation, bounds: Rect) => void): void {
    for (const record of this.records.values()) fn(record.annotation, record.bounds);
  }

  /**
   * Annotations whose bounds intersect `rect`, with their bounds. Order unspecified.
   * `visibleOnly` skips hidden ones (state or style), like `isVisible`.
   */
  forEachIn(
    rect: Rect,
    fn: (annotation: Annotation, bounds: Rect) => void,
    visibleOnly = false,
  ): void {
    const visit = (record: AnnotationRecord) => {
      if (visibleOnly && !this.isRecordVisible(record)) return;
      fn(record.annotation, record.bounds);
    };
    // Covering most of the content (an overview), a scan beats the index: no id lookups.
    const extent = this.index.extent();
    const x1 = rect.x + rect.width;
    const y1 = rect.y + rect.height;
    if (extent) {
      const ix = Math.max(0, Math.min(x1, extent.x + extent.width) - Math.max(rect.x, extent.x));
      const iy = Math.max(0, Math.min(y1, extent.y + extent.height) - Math.max(rect.y, extent.y));
      if (ix * iy > 0.25 * extent.width * extent.height) {
        for (const record of this.records.values()) {
          const bounds = record.bounds;
          if (
            bounds.x <= x1 &&
            bounds.x + bounds.width >= rect.x &&
            bounds.y <= y1 &&
            bounds.y + bounds.height >= rect.y
          )
            visit(record);
        }
        return;
      }
    }
    this.index.visit(rect, 0, (id) => {
      const record = this.records.get(id);
      if (record) visit(record);
    });
  }

  *all(): IterableIterator<Annotation> {
    for (const record of this.records.values()) yield record.annotation;
  }

  get size(): number {
    return this.records.size;
  }

  bounds(id: string): Rect | undefined {
    return this.records.get(id)?.bounds;
  }

  renderer(type: string): ShapeRenderer {
    const renderer = this.shapes.get(type);
    if (!renderer)
      throw new AnnotixError(
        'NOT_FOUND',
        `No renderer is registered for the shape type "${type}".`,
      );
    return renderer;
  }

  setStyle(fn: StyleFunction): void {
    this.styleFn = fn;
    this.invalidateAll();
  }

  invalidateAll(): void {
    for (const level of this.levels) {
      if (!level) continue;
      for (const chunk of level.chunks.values()) this.markChunkDirty(chunk);
    }
    for (const record of this.actives) if (record.active) record.active.dirty = true;
    for (const highlight of this.highlights.values()) highlight.dirty = true;
  }

  // ---------- data ----------

  setAll(list: Iterable<Annotation>): void {
    this.clear();
    const items: { id: string; bounds: Rect }[] = [];
    for (const annotation of list) {
      const record = this.makeRecord(annotation);
      this.records.set(annotation.id, record);
      items.push({ id: annotation.id, bounds: record.bounds });
    }
    this.index.load(items);
    // Only levels in use are populated; others are filled lazily when first needed.
    for (let k = 0; k < this.levels.length; k++) if (this.levels[k]) this.populateLevel(k);
  }

  add(annotation: Annotation): void {
    if (this.records.has(annotation.id)) {
      this.update(annotation);
      return;
    }
    const record = this.makeRecord(annotation);
    this.records.set(annotation.id, record);
    this.index.set(annotation.id, record.bounds);
    this.chunkIn(record);
  }

  /**
   * Updating an annotation moves it into its own Graphics for a short while,
   * so repeated updates (dragging) do not rebuild a chunk every frame.
   */
  update(annotation: Annotation): void {
    const record = this.records.get(annotation.id);
    if (!record) {
      this.add(annotation);
      return;
    }
    if (record.chunked) this.chunkOut(record);
    const renderer = this.renderer(annotation.shape.type);
    record.annotation = annotation;
    record.bounds = renderer.bounds(annotation.shape);
    this.maxDimension = Math.max(this.maxDimension, record.bounds.width, record.bounds.height);
    record.cost = renderer.cost?.(annotation.shape) ?? 8;
    this.index.set(annotation.id, record.bounds);
    const until = performance.now() + this.options.activeMs;
    if (record.active) {
      record.active.dirty = true;
      record.active.until = until;
    } else {
      const graphics = new Graphics();
      this.activeLayer.addChild(graphics);
      record.active = { graphics, until, dirty: true };
      this.actives.add(record);
    }
    const highlight = this.highlights.get(annotation.id);
    if (highlight) highlight.dirty = true;
  }

  remove(id: string): void {
    const record = this.records.get(id);
    if (!record) return;
    if (record.chunked) this.chunkOut(record);
    this.dropActive(record);
    this.records.delete(id);
    this.index.delete(id);
    this.dropHighlight(id);
    this.states.delete(id);
  }

  clear(): void {
    for (const level of this.levels) {
      if (!level) continue;
      for (const chunk of level.chunks.values()) this.destroyChunk(chunk);
    }
    for (const record of this.actives) record.active?.graphics.destroy();
    for (const highlight of this.highlights.values()) highlight.graphics.destroy();
    this.levels = this.levels.map(
      (level) => level && { cell: level.cell, chunks: new Map(), filling: null },
    );
    this.shown.clear();
    this.actives.clear();
    this.highlights.clear();
    this.records.clear();
    this.states.clear();
    this.index.clear();
    this.displayLevel = -1;
    this.maxDimension = 0;
  }

  // ---------- state ----------

  getState(id: string): AnnotationState {
    return this.states.get(id) ?? EMPTY_STATE;
  }

  setState(id: string, patch: AnnotationState): void {
    const record = this.records.get(id);
    if (!record) return;
    const previous = this.getState(id);
    const next: AnnotationState = Object.fromEntries(
      Object.entries({ ...previous, ...patch }).filter(([, on]) => on),
    );
    if (Object.keys(next).length > 0) this.states.set(id, next);
    else this.states.delete(id);

    // Anything other than selected/hovered can change the base look, so chunks must redraw.
    const baseChanged = Object.keys({ ...previous, ...patch }).some(
      (k) => k !== 'selected' && k !== 'hovered' && (previous[k] ?? false) !== (next[k] ?? false),
    );
    if (baseChanged) {
      if (record.chunked) this.forEachCell(record, (chunk) => this.markChunkDirty(chunk));
      if (record.active) record.active.dirty = true;
    }
    if (next.selected || next.hovered) {
      const highlight = this.highlights.get(id);
      if (highlight) highlight.dirty = true;
      else {
        const graphics = new Graphics();
        this.highlightLayer.addChild(graphics);
        this.highlights.set(id, { graphics, dirty: true });
      }
    } else {
      this.dropHighlight(id);
    }
  }

  /**
   * Whether the annotation is drawn at all: not `hidden` and its style is `visible`
   * (base look, ignoring hover/selection). Hit tests and decorators skip invisible ones.
   */
  isVisible(id: string): boolean {
    const record = this.records.get(id);
    return record !== undefined && this.isRecordVisible(record);
  }

  private isRecordVisible(record: AnnotationRecord): boolean {
    const state = this.states.size > 0 ? this.states.get(record.annotation.id) : undefined;
    if (state?.hidden) return false;
    // Only `visible` is needed: skip resolving the rest of the style.
    return this.styleFn(record.annotation, state ?? EMPTY_STATE).visible ?? true;
  }

  /** Ids with a truthy `flag`, e.g. `'selected'`. */
  withState(flag: string): string[] {
    const out: string[] = [];
    for (const [id, state] of this.states) if (state[flag]) out.push(id);
    return out;
  }

  // ---------- frame ----------

  /** Culls and rebuilds within budget. Returns true if another frame should be scheduled. */
  frame(view: { scale: number; bounds: Rect }): boolean {
    let more = false;
    const now = performance.now();
    const bucket = Math.round(Math.log2(view.scale) * 2);
    const exactCtx: MutableContext = {
      scale: view.scale,
      pixel: 1 / view.scale,
      simplified: false,
      state: EMPTY_STATE,
    };
    const bucketChanged = bucket !== this.lastBucket;
    this.lastBucket = bucket;
    // While zooming, existing chunk geometry is just scaled by the GPU (strokes get a bit
    // thinner/thicker); rebuilding every bucket mid-animation would burn the frame budget.
    if (view.scale !== this.lastScale) {
      this.lastScale = view.scale;
      this.lastScaleChange = now;
    }
    const zooming = now - this.lastScaleChange < (this.options.settleMs ?? 150);
    // A long zoom still catches up every 2× so screen-sized things (points, strokes) never drift far.
    if (!zooming || Number.isNaN(this.settledBucket) || Math.abs(bucket - this.settledBucket) >= 2)
      this.settledBucket = bucket;
    else if (bucket !== this.settledBucket) more = true; // come back once it settles
    const buildBucket = this.settledBucket;
    const buildScale = 2 ** (buildBucket / 2);
    const chunkCtx: MutableContext = {
      scale: buildScale,
      pixel: 1 / buildScale,
      simplified: true,
      state: EMPTY_STATE,
    };

    // 1. Merge settled annotations back into chunks.
    for (const record of this.actives) {
      if (record.active && record.active.until <= now) {
        this.dropActive(record);
        this.chunkIn(record);
        // The highlight was blank while the active copy drew the state look; bring it back.
        const highlight = this.highlights.get(record.annotation.id);
        if (highlight) highlight.dirty = true;
      } else {
        more = true;
      }
    }

    // 2. Pick the level (with hysteresis so it does not flip at a boundary).
    const ideal = Math.log2(
      (this.options.targetChunkPx ?? 1024) / (this.options.chunkSize * view.scale),
    );
    if (this.targetLevel < 0 || Math.abs(ideal - this.targetLevel) > 0.75) {
      this.targetLevel = Math.max(0, Math.min(MAX_LEVEL, Math.round(ideal)));
    }
    // With nothing on screen yet, fill the level at once; otherwise a bit per frame while the
    // current level stays up (300K labels take a few frames, not one long one).
    const shownLevel = this.levels[this.displayLevel];
    const target = this.ensureLevel(this.targetLevel, !shownLevel || Boolean(shownLevel.filling));
    if (target.filling) more = true;

    // 3. Find visible chunks at the target level and advance their builds.
    const visible: Chunk[] = [];
    if (!target.filling) {
      for (const chunk of target.chunks.values()) {
        if (chunk.contentDirty) this.recomputeContent(chunk);
        if (chunk.content && intersects(chunk.content, view.bounds)) visible.push(chunk);
      }
    }
    const cx = view.bounds.x + view.bounds.width / 2;
    const cy = view.bounds.y + view.bounds.height / 2;
    // An edit's rebuild clears `dirty` when it starts, so one paused by the budget has to be
    // picked up again by itself.
    const needsWork = (chunk: Chunk) =>
      !chunk.built ||
      chunk.dirty ||
      (chunk.building && !chunk.building.deferSwap) ||
      (!serves(chunk.built, buildBucket) && !serves(chunk.ready, buildBucket));
    const work = visible.filter(needsWork);
    work.sort((a, b) => {
      // Never-built first, then dirty, then closest to the view center.
      if (!a.built !== !b.built) return a.built ? 1 : -1;
      if (a.dirty !== b.dirty) return a.dirty ? -1 : 1;
      return dist(a.content, cx, cy) - dist(b.content, cx, cy);
    });
    let budget = this.options.rebuildBudget;
    let finished = 0;
    const deadline = now + (this.options.buildMs ?? 8);
    for (const chunk of work) {
      if (budget <= 0 || performance.now() > deadline) break;
      budget = this.advanceBuild(chunk, buildBucket, chunkCtx, budget, deadline);
      if (!chunk.building) finished++;
    }
    const pending = work.length - finished;
    if (pending > 0) more = true;
    // Every visible chunk has its zoom rebuild ready: swap them all in the same frame.
    if (pending === 0) {
      for (const chunk of target.chunks.values()) {
        if (!chunk.ready) continue;
        if (serves(chunk.ready, buildBucket) && !chunk.dirty) {
          const wasShown = this.shown.has(chunk);
          if (chunk.built) destroyParts(chunk.built.parts);
          chunk.built = chunk.ready;
          chunk.shown = false;
          if (wasShown) setPartsVisible(chunk, true);
        } else {
          destroyParts(chunk.ready.parts);
        }
        chunk.ready = null;
      }
    }

    // 4. Show the target level once every visible chunk has *some* geometry;
    //    until then keep showing the previous level so nothing pops in half-drawn.
    const ready = !target.filling && visible.every((chunk) => chunk.built);
    let display = this.levels[this.displayLevel];
    if (ready || !display) {
      this.displayLevel = this.targetLevel;
      display = target;
    }
    const nextShown = new Set<Chunk>();
    const showList = display === target ? visible : this.visibleIn(display, view.bounds);
    let drawObjects = 0;
    for (const chunk of showList) {
      if (!chunk.built) continue;
      nextShown.add(chunk);
      chunk.lastUsed = now;
      drawObjects += chunk.built.parts.length;
    }
    for (const chunk of this.shown) if (!nextShown.has(chunk)) setPartsVisible(chunk, false);
    for (const chunk of nextShown) setPartsVisible(chunk, true);
    this.shown = nextShown;

    // 5. Active annotations and highlights are few; draw them at exact scale.
    for (const record of this.actives) {
      const { active } = record;
      if (!active) continue;
      if (active.dirty || bucketChanged) {
        this.drawSingle(active.graphics, record, this.getState(record.annotation.id), exactCtx);
        active.dirty = false;
      }
      active.graphics.visible = intersects(record.bounds, view.bounds);
    }
    for (const [id, highlight] of this.highlights) {
      const record = this.records.get(id);
      if (!record) continue;
      if (highlight.dirty || bucketChanged) {
        if (record.active) highlight.graphics.clear();
        else this.drawSingle(highlight.graphics, record, this.getState(id), exactCtx);
        highlight.dirty = false;
      }
      highlight.graphics.visible = intersects(record.bounds, view.bounds);
    }

    // 6. Free geometry nobody has looked at for a while.
    if (now - this.lastEvict > 1000) {
      this.lastEvict = now;
      this.evict(now);
    }

    this.stats = {
      annotations: this.records.size,
      level: this.displayLevel,
      chunks: target.chunks.size,
      visibleChunks: visible.length,
      drawObjects: drawObjects + this.actives.size + this.highlights.size,
      rebuiltChunks: finished,
      pendingChunks: pending,
      active: this.actives.size,
    };
    return more;
  }

  // ---------- chunk internals ----------

  /** One container per zIndex value, kept sorted, so stacking holds across chunk borders. */
  private band(zIndex: number): Container {
    let band = this.bands.get(zIndex);
    if (!band) {
      band = new Container({ label: `annotix:z${zIndex}` });
      band.zIndex = zIndex;
      this.bands.set(zIndex, band);
      this.chunkLayer.addChild(band);
      this.chunkLayer.sortableChildren = true;
    }
    return band;
  }

  private ensureLevel(k: number, sync: boolean): Level {
    let level = this.levels[k];
    if (!level) {
      level = {
        cell: this.options.chunkSize * 2 ** k,
        chunks: new Map(),
        filling: this.records.values(),
      };
      this.levels[k] = level;
    }
    if (level.filling)
      this.fillLevel(level, k, sync ? Number.POSITIVE_INFINITY : performance.now() + FILL_MS);
    return level;
  }

  private populateLevel(k: number): void {
    const level = this.levels[k];
    if (!level) return;
    level.filling = this.records.values();
    this.fillLevel(level, k, Number.POSITIVE_INFINITY);
  }

  /**
   * Sorts more records into the level's cells, until `deadline`. The iterator is live:
   * records added meanwhile are visited too (adding twice is harmless), removed ones skipped.
   */
  private fillLevel(level: Level, k: number, deadline: number): void {
    const it = level.filling;
    if (!it) return;
    for (let i = 1; ; i++) {
      if ((i & 1023) === 0 && performance.now() > deadline) return;
      const next = it.next();
      if (next.done) {
        level.filling = null;
        return;
      }
      const record = next.value;
      if (record.chunked || !record.active) {
        this.addToLevel(record, level, k);
        if (!record.active) record.chunked = true;
      }
    }
  }

  private addToLevel(record: AnnotationRecord, level: Level, k: number): void {
    const bounds = record.bounds;
    const zIndex = record.annotation.zIndex ?? 0;
    const key = cellKey(
      Math.floor((bounds.x + bounds.width / 2) / level.cell),
      Math.floor((bounds.y + bounds.height / 2) / level.cell),
      zIndex,
    );
    let chunk = level.chunks.get(key);
    if (!chunk) {
      chunk = {
        zIndex,
        key,
        ids: new Set(),
        content: null,
        contentDirty: false,
        dirty: true,
        built: null,
        building: null,
        ready: null,
        lastUsed: 0,
        shown: false,
      };
      level.chunks.set(key, chunk);
    }
    chunk.ids.add(record.annotation.id);
    if (!chunk.contentDirty) {
      const content = chunk.content;
      if (!content)
        chunk.content = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
      else {
        // Grow in place: the chunk owns this rect (no allocation per record).
        const x1 = Math.max(content.x + content.width, bounds.x + bounds.width);
        const y1 = Math.max(content.y + content.height, bounds.y + bounds.height);
        content.x = Math.min(content.x, bounds.x);
        content.y = Math.min(content.y, bounds.y);
        content.width = x1 - content.x;
        content.height = y1 - content.y;
      }
    }
    this.markChunkDirty(chunk);
    record.cells[k] = key;
  }

  private chunkIn(record: AnnotationRecord): void {
    this.levels.forEach((level, k) => {
      if (level) this.addToLevel(record, level, k);
    });
    record.chunked = true;
  }

  private chunkOut(record: AnnotationRecord): void {
    this.forEachCell(record, (chunk, level) => {
      chunk.ids.delete(record.annotation.id);
      if (chunk.ids.size === 0) {
        this.destroyChunk(chunk);
        level.chunks.delete(chunk.key);
        return;
      }
      chunk.contentDirty = true;
      this.markChunkDirty(chunk);
    });
    record.cells = [];
    record.chunked = false;
  }

  private forEachCell(record: AnnotationRecord, fn: (chunk: Chunk, level: Level) => void): void {
    for (let k = 0; k < record.cells.length; k++) {
      const key = record.cells[k];
      const level = this.levels[k];
      const chunk = key !== undefined ? level?.chunks.get(key) : undefined;
      if (chunk && level) fn(chunk, level);
    }
  }

  private markChunkDirty(chunk: Chunk): void {
    chunk.dirty = true;
    if (chunk.building) {
      // Its id snapshot is stale; start over next time.
      destroyParts(chunk.building.parts);
      chunk.building.mesh = null;
      chunk.building = null;
    }
  }

  private visibleIn(level: Level, bounds: Rect): Chunk[] {
    const out: Chunk[] = [];
    for (const chunk of level.chunks.values()) {
      if (chunk.contentDirty) this.recomputeContent(chunk);
      if (chunk.content && intersects(chunk.content, bounds)) out.push(chunk);
    }
    return out;
  }

  private recomputeContent(chunk: Chunk): void {
    let rect: Rect | null = null;
    for (const id of chunk.ids) {
      const bounds = this.records.get(id)?.bounds;
      if (bounds) rect = rect ? unionRect(rect, bounds) : { ...bounds };
    }
    chunk.content = rect;
    chunk.contentDirty = false;
  }

  /** Draws up to `budget` vertices of `chunk`. Returns the budget left. */
  private advanceBuild(
    chunk: Chunk,
    bucket: number,
    ctx: MutableContext,
    budget: number,
    deadline = Number.POSITIVE_INFINITY,
  ): number {
    if (!chunk.building || chunk.building.bucket !== bucket) {
      if (chunk.building) destroyParts(chunk.building.parts);
      chunk.building = {
        bucket,
        ids: [...chunk.ids],
        next: 0,
        parts: [],
        graphics: null,
        graphicsCost: 0,
        mesh: null,
        deferSwap: Boolean(chunk.built) && !chunk.dirty,
        baked: false,
      };
      if (chunk.ready) {
        destroyParts(chunk.ready.parts);
        chunk.ready = null;
      }
      chunk.dirty = false;
    }
    const build = chunk.building;
    const partBudget = this.options.partBudget ?? 4_000;
    let steps = 0;
    while (build.next < build.ids.length && budget > 0) {
      // Check the clock now and then; tessellating a part (prepare) is the costly step.
      if ((++steps & 31) === 0 && performance.now() > deadline) break;
      const id = build.ids[build.next++];
      if (id === undefined) break;
      const record = this.records.get(id);
      if (!record?.chunked) continue;
      const state = this.states.get(id);
      if (state?.hidden) continue;
      const base =
        state && (state.selected || state.hovered)
          ? { ...state, selected: false, hovered: false }
          : (state ?? EMPTY_STATE);
      const style = resolveStyle(this.styleFn(record.annotation, base));
      if (!style.visible) continue;
      const renderer = this.renderer(record.annotation.shape.type);
      const bounds = record.bounds;
      if (
        ctx.simplified &&
        renderer.dot !== false &&
        Math.max(bounds.width, bounds.height) * ctx.scale < DOT_PX
      ) {
        // A few screen px: a square in the shape's color, 4 vertices in the chunk mesh.
        build.mesh ??= new MeshBuilder();
        buildDot(
          build.mesh,
          bounds,
          packColor(style.stroke ?? style.fill ?? 0xffffff, Math.max(style.strokeAlpha, 0.6)),
          ctx.pixel,
        );
        if (build.mesh.vertexCount >= MESH_PART_VERTS) this.flushMesh(chunk, build);
        budget--;
        continue;
      }
      ctx.state = base; // reused object: no allocation per shape
      if (renderer.build) {
        build.mesh ??= new MeshBuilder();
        renderer.build(build.mesh, record.annotation.shape, style, ctx);
        if (build.mesh.baked) build.baked = true;
        if (build.mesh.vertexCount >= MESH_PART_VERTS) this.flushMesh(chunk, build);
        budget -= record.cost;
        continue;
      }
      if (!build.graphics || build.graphicsCost >= partBudget) {
        if (build.graphics) this.options.prepare?.(build.graphics);
        build.graphics = new Graphics();
        build.baked = true;
        build.graphics.visible = false;
        this.band(chunk.zIndex).addChild(build.graphics);
        build.parts.push(build.graphics);
        build.graphicsCost = 0;
      }
      renderer.draw(build.graphics, record.annotation.shape, style, ctx);
      build.graphicsCost += record.cost;
      budget -= record.cost;
    }
    if (build.next >= build.ids.length && build.graphics) this.options.prepare?.(build.graphics);
    if (build.next >= build.ids.length) this.flushMesh(chunk, build);
    if (build.next >= build.ids.length && build.deferSwap) {
      chunk.ready = { bucket: build.bucket, parts: build.parts, zoomFree: !build.baked };
      chunk.building = null;
    } else if (build.next >= build.ids.length) {
      // Swap the finished back buffer in.
      if (chunk.ready) {
        destroyParts(chunk.ready.parts);
        chunk.ready = null;
      }
      const wasShown = this.shown.has(chunk);
      if (chunk.built) destroyParts(chunk.built.parts);
      chunk.built = { bucket: build.bucket, parts: build.parts, zoomFree: !build.baked };
      chunk.building = null;
      chunk.shown = false;
      if (wasShown) setPartsVisible(chunk, true);
    }
    return budget;
  }

  private flushMesh(chunk: Chunk, build: Build): void {
    const mesh = build.mesh?.finish();
    if (!mesh) return;
    mesh.visible = false;
    this.band(chunk.zIndex).addChild(mesh);
    build.parts.push(mesh);
  }

  private destroyChunk(chunk: Chunk): void {
    if (chunk.built) destroyParts(chunk.built.parts);
    if (chunk.building) {
      destroyParts(chunk.building.parts);
    }
    if (chunk.ready) destroyParts(chunk.ready.parts);
    chunk.built = null;
    chunk.building = null;
    chunk.ready = null;
    this.shown.delete(chunk);
  }

  private evict(now: number): void {
    const keep = this.options.evictMs ?? 8000;
    for (let k = 0; k < this.levels.length; k++) {
      const level = this.levels[k];
      if (!level || k === this.targetLevel || k === this.displayLevel) continue;
      for (const chunk of level.chunks.values()) {
        if (chunk.built && now - chunk.lastUsed > keep) this.destroyChunk(chunk);
      }
    }
  }

  // ---------- record internals ----------

  private makeRecord(annotation: Annotation): AnnotationRecord {
    const renderer = this.renderer(annotation.shape.type);
    const bounds = renderer.bounds(annotation.shape);
    this.maxDimension = Math.max(this.maxDimension, bounds.width, bounds.height);
    return {
      annotation,
      bounds,
      cost: renderer.cost?.(annotation.shape) ?? 8,
      chunked: false,
      cells: [],
      active: null,
    };
  }

  private drawSingle(
    graphics: Graphics,
    record: AnnotationRecord,
    state: AnnotationState,
    ctx: MutableContext,
  ): void {
    graphics.clear();
    if (state.hidden) return;
    const style = resolveStyle(this.styleFn(record.annotation, state));
    if (!style.visible) return;
    ctx.state = state;
    this.renderer(record.annotation.shape.type).draw(graphics, record.annotation.shape, style, ctx);
  }

  private dropActive(record: AnnotationRecord): void {
    if (!record.active) return;
    record.active.graphics.destroy();
    record.active = null;
    this.actives.delete(record);
  }

  private dropHighlight(id: string): void {
    const highlight = this.highlights.get(id);
    if (!highlight) return;
    highlight.graphics.destroy();
    this.highlights.delete(id);
  }
}

function setPartsVisible(chunk: Chunk, on: boolean): void {
  if (chunk.shown === on || !chunk.built) return;
  for (const part of chunk.built.parts) part.visible = on;
  chunk.shown = on;
}

function dist(rect: Rect | null, x: number, y: number): number {
  if (!rect) return Number.POSITIVE_INFINITY;
  return Math.hypot(rect.x + rect.width / 2 - x, rect.y + rect.height / 2 - y);
}
