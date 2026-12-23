import { type Annotation, intersects, type Rect, SpatialIndex, unionRect } from '@annotix/core';
import { Container, Graphics, Mesh } from 'pixi.js';
import { destroyBuiltMesh, MeshBuilder, packColor } from './mesh-builder';
import { buildDot, type DrawContext, type ShapeRenderer } from './shapes';
import { type AnnotationState, resolveStyle, type StyleFunction } from './style';

/**
 * Annotations are drawn in spatial chunks, organised as a quadtree of levels:
 * level 0 cells are `chunkSize` image px, level k cells are `chunkSize · 2^k`.
 * The level is picked so a cell is roughly `targetChunkPx` screen px, which keeps the
 * number of draw objects small at every zoom (a 200k² slide zoomed out is a handful of
 * Graphics, not thousands).
 *
 * Chunks are rebuilt into a back buffer over several frames (within a vertex budget)
 * and swapped in when complete, so zooming never shows half-built chunks.
 */

/**
 * A chunk's drawing: meshes for shapes with a `build` (the built-ins) and for dots,
 * Graphics for the others.
 */
type Part = Graphics | Mesh;

/** Vertices per built mesh. */
const MESH_PART_VERTS = 65_536;

function destroyParts(parts: Part[]): void {
  for (const p of parts) {
    if (p instanceof Mesh) destroyBuiltMesh(p);
    else p.destroy();
  }
}

/**
 * A chunk's cell in its level. Small integers (a V8 Smi, no string building or hashing) for
 * the usual case; a string for zIndex bands and cells beyond ±16384.
 */
type ChunkKey = number | string;
const CELL_RANGE = 16_384;

function cellKey(cx: number, cy: number, z: number): ChunkKey {
  if (z === 0 && cx >= -CELL_RANGE && cx < CELL_RANGE && cy >= -CELL_RANGE && cy < CELL_RANGE)
    return ((cy + CELL_RANGE) << 15) | (cx + CELL_RANGE);
  return `${z}|${cx},${cy}`;
}

/** Shapes smaller than this many screen px are drawn as a square dot when zoomed out. */
const DOT_PX = 3;

interface Build {
  bucket: number;
  ids: string[];
  i: number;
  parts: Part[];
  cur: Graphics | null;
  curCost: number;
  /** Collects triangles of shapes that can `build` (flushed into a Mesh part). */
  mesh: MeshBuilder | null;
  /** Only the zoom bucket changed: hold the result and swap it in together with its neighbours. */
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
  !!built && (built.bucket === bucket || (built.zoomFree && built.bucket > bucket));

interface Chunk {
  level: number;
  /** Stacking band (annotation zIndex). */
  z: number;
  key: ChunkKey;
  ids: Set<string>;
  content: Rect | null;
  contentDirty: boolean;
  /** Membership or style changed since `built` was made. */
  dirty: boolean;
  built: Built | null;
  building: Build | null;
  /** Finished zoom rebuild waiting for the rest of the view, so chunks don't pop in one by one. */
  ready: Built | null;
  lastUsed: number;
  shown: boolean;
}

interface Level {
  cell: number;
  chunks: Map<ChunkKey, Chunk>;
  /** Records still to sort into this level's cells (a new level fills over a few frames). */
  filling: IterableIterator<Rec> | null;
}

/** Time per frame for sorting records into a new level's cells, ms. */
const FILL_MS = 6;

interface Rec {
  a: Annotation;
  bounds: Rect;
  cost: number;
  /** True while the annotation lives in chunks (false while active). */
  chunked: boolean;
  /** Cell key per populated level. */
  cells: (ChunkKey | undefined)[];
  active: { g: Graphics; until: number; dirty: boolean } | null;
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
  /** Vertices per Graphics object inside a chunk. Default 4 000. */
  partBudget?: number;
  /**
   * Tessellates a finished part now. Pixi otherwise does it lazily on the first render it is
   * visible in, which for a zoom rebuild is the frame all chunks swap in together.
   */
  prepare?: (g: Graphics) => void;
  /** Time for rebuilds per frame, ms, on top of `rebuildBudget`. Default 8. */
  buildMs?: number;
  /** Built geometry of unused levels is freed after this many ms. Default 8000. */
  evictMs?: number;
  /** Zoom-dependent rebuilds wait until the scale has been still this long. Default 150. */
  settleMs?: number;
}

export interface LayerStats {
  annotations: number;
  level: number;
  chunks: number;
  visibleChunks: number;
  drawObjects: number;
  rebuiltChunks: number;
  pendingChunks: number;
  active: number;
}

const EMPTY_STATE: AnnotationState = Object.freeze({});
const MAX_LEVEL = 16;

export class AnnotationLayer {
  readonly container = new Container({ label: 'annotix:annotations' });
  readonly index = new SpatialIndex();
  private chunkLayer = new Container({ label: 'annotix:chunks' });
  private bands = new Map<number, Container>();
  private activeLayer = new Container({ label: 'annotix:active' });
  private highlightLayer = new Container({ label: 'annotix:highlights' });
  private records = new Map<string, Rec>();
  private levels: (Level | undefined)[] = [];
  private shown = new Set<Chunk>();
  private actives = new Set<Rec>();
  private states = new Map<string, AnnotationState>();
  private highlights = new Map<string, { g: Graphics; dirty: boolean }>();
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
    private shapes: Map<string, ShapeRenderer<never>>,
    style: StyleFunction,
    private opts: AnnotationLayerOptions,
  ) {
    this.styleFn = style;
    this.container.addChild(this.chunkLayer, this.activeLayer, this.highlightLayer);
  }

  get(id: string): Annotation | undefined {
    return this.records.get(id)?.a;
  }

  forEach(fn: (a: Annotation, bounds: Rect) => void): void {
    for (const r of this.records.values()) fn(r.a, r.bounds);
  }

  /**
   * Annotations whose bounds intersect `rect`, with their bounds. Order unspecified.
   * `visibleOnly` skips hidden ones (state or style), like `isVisible`.
   */
  forEachIn(rect: Rect, fn: (a: Annotation, bounds: Rect) => void, visibleOnly = false): void {
    const visit = (r: Rec) => {
      if (visibleOnly && !this.recVisible(r)) return;
      fn(r.a, r.bounds);
    };
    // Covering most of the content (an overview), a scan beats the index: no id lookups.
    const ext = this.index.extent();
    const x1 = rect.x + rect.width;
    const y1 = rect.y + rect.height;
    if (ext) {
      const ix = Math.max(0, Math.min(x1, ext.x + ext.width) - Math.max(rect.x, ext.x));
      const iy = Math.max(0, Math.min(y1, ext.y + ext.height) - Math.max(rect.y, ext.y));
      if (ix * iy > 0.25 * ext.width * ext.height) {
        for (const r of this.records.values()) {
          const b = r.bounds;
          if (b.x <= x1 && b.x + b.width >= rect.x && b.y <= y1 && b.y + b.height >= rect.y)
            visit(r);
        }
        return;
      }
    }
    this.index.visit(rect, 0, (id) => {
      const r = this.records.get(id);
      if (r) visit(r);
    });
  }

  *all(): IterableIterator<Annotation> {
    for (const r of this.records.values()) yield r.a;
  }

  get size(): number {
    return this.records.size;
  }

  bounds(id: string): Rect | undefined {
    return this.records.get(id)?.bounds;
  }

  renderer(type: string): ShapeRenderer<never> {
    const r = this.shapes.get(type);
    if (!r) throw new Error(`annotix: no renderer registered for shape type "${type}"`);
    return r;
  }

  setStyle(fn: StyleFunction): void {
    this.styleFn = fn;
    this.invalidateAll();
  }

  invalidateAll(): void {
    for (const level of this.levels) {
      if (!level) continue;
      for (const c of level.chunks.values()) this.markChunkDirty(c);
    }
    for (const r of this.actives) if (r.active) r.active.dirty = true;
    for (const h of this.highlights.values()) h.dirty = true;
  }

  // ---------- data ----------

  setAll(list: Iterable<Annotation>): void {
    this.clear();
    const items: { id: string; bounds: Rect }[] = [];
    for (const a of list) {
      const rec = this.makeRec(a);
      this.records.set(a.id, rec);
      items.push({ id: a.id, bounds: rec.bounds });
    }
    this.index.load(items);
    // Only levels in use are populated; others are filled lazily when first needed.
    for (let k = 0; k < this.levels.length; k++) if (this.levels[k]) this.populateLevel(k);
  }

  add(a: Annotation): void {
    if (this.records.has(a.id)) {
      this.update(a);
      return;
    }
    const rec = this.makeRec(a);
    this.records.set(a.id, rec);
    this.index.set(a.id, rec.bounds);
    this.chunkIn(rec);
  }

  /**
   * Updating an annotation moves it into its own Graphics for a short while,
   * so repeated updates (dragging) don't rebuild a chunk every frame.
   */
  update(a: Annotation): void {
    const rec = this.records.get(a.id);
    if (!rec) {
      this.add(a);
      return;
    }
    if (rec.chunked) this.chunkOut(rec);
    const r = this.renderer(a.shape.type);
    rec.a = a;
    rec.bounds = r.bounds(a.shape as never);
    this.maxDimension = Math.max(this.maxDimension, rec.bounds.width, rec.bounds.height);
    rec.cost = r.cost?.(a.shape as never) ?? 8;
    this.index.set(a.id, rec.bounds);
    const until = performance.now() + this.opts.activeMs;
    if (rec.active) {
      rec.active.dirty = true;
      rec.active.until = until;
    } else {
      const g = new Graphics();
      this.activeLayer.addChild(g);
      rec.active = { g, until, dirty: true };
      this.actives.add(rec);
    }
    const h = this.highlights.get(a.id);
    if (h) h.dirty = true;
  }

  remove(id: string): void {
    const rec = this.records.get(id);
    if (!rec) return;
    if (rec.chunked) this.chunkOut(rec);
    this.dropActive(rec);
    this.records.delete(id);
    this.index.delete(id);
    this.dropHighlight(id);
    this.states.delete(id);
  }

  clear(): void {
    for (const level of this.levels) {
      if (!level) continue;
      for (const c of level.chunks.values()) this.destroyChunk(c);
    }
    for (const r of this.actives) r.active?.g.destroy();
    for (const h of this.highlights.values()) h.g.destroy();
    this.levels = this.levels.map((l) => l && { cell: l.cell, chunks: new Map(), filling: null });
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
    const rec = this.records.get(id);
    if (!rec) return;
    const prev = this.getState(id);
    const next: AnnotationState = { ...prev, ...patch };
    for (const k of Object.keys(next)) if (!next[k]) delete next[k];
    if (Object.keys(next).length) this.states.set(id, next);
    else this.states.delete(id);

    // Anything other than selected/hovered can change the base look, so chunks must redraw.
    const baseChanged = Object.keys({ ...prev, ...patch }).some(
      (k) => k !== 'selected' && k !== 'hovered' && !!prev[k] !== !!next[k],
    );
    if (baseChanged) {
      if (rec.chunked) this.forEachCell(rec, (c) => this.markChunkDirty(c));
      if (rec.active) rec.active.dirty = true;
    }
    if (next.selected || next.hovered) {
      const h = this.highlights.get(id);
      if (h) h.dirty = true;
      else {
        const g = new Graphics();
        this.highlightLayer.addChild(g);
        this.highlights.set(id, { g, dirty: true });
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
    const rec = this.records.get(id);
    return !!rec && this.recVisible(rec);
  }

  private recVisible(rec: Rec): boolean {
    const state = this.states.size ? this.states.get(rec.a.id) : undefined;
    if (state?.hidden) return false;
    // Only `visible` is needed: skip resolving the rest of the style.
    return this.styleFn(rec.a, state ?? EMPTY_STATE).visible ?? true;
  }

  /** Ids with a truthy `flag`, e.g. `'selected'`. */
  withState(flag: string): string[] {
    const out: string[] = [];
    for (const [id, s] of this.states) if (s[flag]) out.push(id);
    return out;
  }

  // ---------- frame ----------

  /** Culls and rebuilds within budget. Returns true if another frame should be scheduled. */
  frame(view: { scale: number; bounds: Rect }): boolean {
    let more = false;
    const now = performance.now();
    const bucket = Math.round(Math.log2(view.scale) * 2);
    const exactCtx: DrawContext = {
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
    const zooming = now - this.lastScaleChange < (this.opts.settleMs ?? 150);
    // A long zoom still catches up every 2× so screen-sized things (points, strokes) never drift far.
    if (!zooming || Number.isNaN(this.settledBucket) || Math.abs(bucket - this.settledBucket) >= 2)
      this.settledBucket = bucket;
    else if (bucket !== this.settledBucket) more = true; // come back once it settles
    const buildBucket = this.settledBucket;
    const buildScale = 2 ** (buildBucket / 2);
    const chunkCtx: DrawContext = {
      scale: buildScale,
      pixel: 1 / buildScale,
      simplified: true,
      state: EMPTY_STATE,
    };

    // 1. Merge settled annotations back into chunks.
    for (const rec of this.actives) {
      if (rec.active && rec.active.until <= now) {
        this.dropActive(rec);
        this.chunkIn(rec);
        // The highlight was blank while the active copy drew the state look; bring it back.
        const h = this.highlights.get(rec.a.id);
        if (h) h.dirty = true;
      } else more = true;
    }

    // 2. Pick the level (with hysteresis so it doesn't flip at a boundary).
    const ideal = Math.log2((this.opts.targetChunkPx ?? 1024) / (this.opts.chunkSize * view.scale));
    if (this.targetLevel < 0 || Math.abs(ideal - this.targetLevel) > 0.75) {
      this.targetLevel = Math.max(0, Math.min(MAX_LEVEL, Math.round(ideal)));
    }
    // With nothing on screen yet, fill the level at once; otherwise a bit per frame while the
    // current level stays up (300k labels take a few frames, not one long one).
    const shownLevel = this.levels[this.displayLevel];
    const target = this.ensureLevel(this.targetLevel, !shownLevel || !!shownLevel.filling);
    if (target.filling) more = true;

    // 3. Find visible chunks at the target level and advance their builds.
    const visible: Chunk[] = [];
    if (!target.filling)
      for (const c of target.chunks.values()) {
        if (c.contentDirty) this.recomputeContent(c);
        if (c.content && intersects(c.content, view.bounds)) visible.push(c);
      }
    const cx = view.bounds.x + view.bounds.width / 2;
    const cy = view.bounds.y + view.bounds.height / 2;
    const needsWork = (c: Chunk) =>
      !c.built || c.dirty || (!serves(c.built, buildBucket) && !serves(c.ready, buildBucket));
    const work = visible.filter(needsWork);
    work.sort((a, b) => {
      // Never-built first, then dirty, then closest to the view center.
      if (!a.built !== !b.built) return a.built ? 1 : -1;
      if (a.dirty !== b.dirty) return a.dirty ? -1 : 1;
      return dist(a.content as Rect, cx, cy) - dist(b.content as Rect, cx, cy);
    });
    let budget = this.opts.rebuildBudget;
    let finished = 0;
    const deadline = now + (this.opts.buildMs ?? 8);
    for (const c of work) {
      if (budget <= 0 || performance.now() > deadline) break;
      budget = this.advanceBuild(c, buildBucket, chunkCtx, budget, deadline);
      if (!c.building) finished++;
    }
    const pending = work.length - finished;
    if (pending > 0) more = true;
    // Every visible chunk has its zoom rebuild ready: swap them all in the same frame.
    if (pending === 0) {
      for (const c of target.chunks.values()) {
        if (!c.ready) continue;
        if (serves(c.ready, buildBucket) && !c.dirty) {
          const wasShown = this.shown.has(c);
          if (c.built) destroyParts(c.built.parts);
          c.built = c.ready;
          c.shown = false;
          if (wasShown) setPartsVisible(c, true);
        } else destroyParts(c.ready.parts);
        c.ready = null;
      }
    }

    // 4. Show the target level once every visible chunk has *some* geometry;
    //    until then keep showing the previous level so nothing pops in half-drawn.
    const ready = !target.filling && visible.every((c) => c.built);
    if (ready || this.displayLevel < 0 || !this.levels[this.displayLevel])
      this.displayLevel = this.targetLevel;
    const display = this.levels[this.displayLevel] as Level;
    const nextShown = new Set<Chunk>();
    const showList = display === target ? visible : this.visibleIn(display, view.bounds);
    let drawObjects = 0;
    for (const c of showList) {
      if (!c.built) continue;
      nextShown.add(c);
      c.lastUsed = now;
      drawObjects += c.built.parts.length;
    }
    for (const c of this.shown) if (!nextShown.has(c)) setPartsVisible(c, false);
    for (const c of nextShown) setPartsVisible(c, true);
    this.shown = nextShown;

    // 5. Active annotations and highlights are few; draw them at exact scale.
    for (const rec of this.actives) {
      const act = rec.active;
      if (!act) continue;
      if (act.dirty || bucketChanged) {
        this.drawSingle(act.g, rec, this.getState(rec.a.id), exactCtx);
        act.dirty = false;
      }
      act.g.visible = intersects(rec.bounds, view.bounds);
    }
    for (const [id, h] of this.highlights) {
      const rec = this.records.get(id);
      if (!rec) continue;
      if (h.dirty || bucketChanged) {
        if (rec.active) h.g.clear();
        else this.drawSingle(h.g, rec, this.getState(id), exactCtx);
        h.dirty = false;
      }
      h.g.visible = intersects(rec.bounds, view.bounds);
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
  private band(z: number): Container {
    let band = this.bands.get(z);
    if (!band) {
      band = new Container({ label: `annotix:z${z}` });
      band.zIndex = z;
      this.bands.set(z, band);
      this.chunkLayer.addChild(band);
      this.chunkLayer.sortableChildren = true;
    }
    return band;
  }

  private ensureLevel(k: number, sync: boolean): Level {
    let level = this.levels[k];
    if (!level) {
      level = {
        cell: this.opts.chunkSize * 2 ** k,
        chunks: new Map(),
        filling: this.records.values(),
      };
      this.levels[k] = level;
    }
    if (level.filling) this.fillLevel(level, k, sync ? Infinity : performance.now() + FILL_MS);
    return level;
  }

  private populateLevel(k: number): void {
    const level = this.levels[k] as Level;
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
      const rec = next.value;
      if (rec.chunked || !rec.active) {
        this.addToLevel(rec, k);
        if (!rec.active) rec.chunked = true;
      }
    }
  }

  private addToLevel(rec: Rec, k: number): void {
    const level = this.levels[k] as Level;
    const b = rec.bounds;
    const z = rec.a.zIndex ?? 0;
    const key = cellKey(
      Math.floor((b.x + b.width / 2) / level.cell),
      Math.floor((b.y + b.height / 2) / level.cell),
      z,
    );
    let c = level.chunks.get(key);
    if (!c) {
      c = {
        level: k,
        z,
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
      level.chunks.set(key, c);
    }
    c.ids.add(rec.a.id);
    if (!c.contentDirty) {
      const r = c.content;
      if (!r) c.content = { x: b.x, y: b.y, width: b.width, height: b.height };
      else {
        // Grow in place: the chunk owns this rect (no allocation per record).
        const x1 = Math.max(r.x + r.width, b.x + b.width);
        const y1 = Math.max(r.y + r.height, b.y + b.height);
        r.x = Math.min(r.x, b.x);
        r.y = Math.min(r.y, b.y);
        r.width = x1 - r.x;
        r.height = y1 - r.y;
      }
    }
    this.markChunkDirty(c);
    rec.cells[k] = key;
  }

  private chunkIn(rec: Rec): void {
    for (let k = 0; k < this.levels.length; k++) if (this.levels[k]) this.addToLevel(rec, k);
    rec.chunked = true;
  }

  private chunkOut(rec: Rec): void {
    this.forEachCell(rec, (c, level) => {
      c.ids.delete(rec.a.id);
      if (c.ids.size === 0) {
        this.destroyChunk(c);
        level.chunks.delete(c.key);
        return;
      }
      c.contentDirty = true;
      this.markChunkDirty(c);
    });
    rec.cells = [];
    rec.chunked = false;
  }

  private forEachCell(rec: Rec, fn: (c: Chunk, level: Level) => void): void {
    for (let k = 0; k < rec.cells.length; k++) {
      const key = rec.cells[k];
      const level = this.levels[k];
      const c = key !== undefined ? level?.chunks.get(key) : undefined;
      if (c && level) fn(c, level);
    }
  }

  private markChunkDirty(c: Chunk): void {
    c.dirty = true;
    if (c.building) {
      // Its id snapshot is stale; start over next time.
      destroyParts(c.building.parts);
      c.building.mesh = null;
      c.building = null;
    }
  }

  private visibleIn(level: Level, bounds: Rect): Chunk[] {
    const out: Chunk[] = [];
    for (const c of level.chunks.values()) {
      if (c.contentDirty) this.recomputeContent(c);
      if (c.content && intersects(c.content, bounds)) out.push(c);
    }
    return out;
  }

  private recomputeContent(c: Chunk): void {
    let r: Rect | null = null;
    for (const id of c.ids) {
      const b = this.records.get(id)?.bounds;
      if (b) r = r ? unionRect(r, b) : { ...b };
    }
    c.content = r;
    c.contentDirty = false;
  }

  /** Draws up to `budget` vertices of chunk `c`. Returns the budget left. */
  private advanceBuild(
    c: Chunk,
    bucket: number,
    ctx: DrawContext,
    budget: number,
    deadline = Number.POSITIVE_INFINITY,
  ): number {
    if (!c.building || c.building.bucket !== bucket) {
      if (c.building) destroyParts(c.building.parts);
      c.building = {
        bucket,
        ids: [...c.ids],
        i: 0,
        parts: [],
        cur: null,
        curCost: 0,
        mesh: null,
        deferSwap: !!c.built && !c.dirty,
        baked: false,
      };
      if (c.ready) {
        destroyParts(c.ready.parts);
        c.ready = null;
      }
      c.dirty = false;
    }
    const b = c.building;
    const partBudget = this.opts.partBudget ?? 4_000;
    let n = 0;
    while (b.i < b.ids.length && budget > 0) {
      // Check the clock now and then; tessellating a part (prepare) is the costly step.
      if ((++n & 31) === 0 && performance.now() > deadline) break;
      const id = b.ids[b.i++] as string;
      const rec = this.records.get(id);
      if (!rec?.chunked) continue;
      const state = this.states.get(id);
      if (state?.hidden) continue;
      const base =
        state && (state.selected || state.hovered)
          ? { ...state, selected: false, hovered: false }
          : (state ?? EMPTY_STATE);
      const style = resolveStyle(this.styleFn(rec.a, base));
      if (!style.visible) continue;
      const r = this.renderer(rec.a.shape.type);
      const bd = rec.bounds;
      if (ctx.simplified && r.dot !== false && Math.max(bd.width, bd.height) * ctx.scale < DOT_PX) {
        // A few screen px: a square in the shape's colour, 4 vertices in the chunk mesh.
        b.mesh ??= new MeshBuilder();
        buildDot(
          b.mesh,
          bd,
          packColor(style.stroke ?? style.fill ?? 0xffffff, Math.max(style.strokeAlpha, 0.6)),
          ctx.pixel,
        );
        if (b.mesh.vertexCount >= MESH_PART_VERTS) this.flushMesh(c, b);
        budget -= 1;
        continue;
      }
      ctx.state = base; // reused object: no allocation per shape
      if (r.build) {
        b.mesh ??= new MeshBuilder();
        r.build(b.mesh, rec.a.shape as never, style, ctx);
        if (b.mesh.baked) b.baked = true;
        if (b.mesh.vertexCount >= MESH_PART_VERTS) this.flushMesh(c, b);
        budget -= rec.cost;
        continue;
      }
      if (!b.cur || b.curCost >= partBudget) {
        if (b.cur) this.opts.prepare?.(b.cur);
        b.cur = new Graphics();
        b.baked = true;
        b.cur.visible = false;
        this.band(c.z).addChild(b.cur);
        b.parts.push(b.cur);
        b.curCost = 0;
      }
      r.draw(b.cur, rec.a.shape as never, style, ctx);
      b.curCost += rec.cost;
      budget -= rec.cost;
    }
    if (b.i >= b.ids.length && b.cur) this.opts.prepare?.(b.cur);
    if (b.i >= b.ids.length) this.flushMesh(c, b);
    if (b.i >= b.ids.length && b.deferSwap) {
      c.ready = { bucket: b.bucket, parts: b.parts, zoomFree: !b.baked };
      c.building = null;
    } else if (b.i >= b.ids.length) {
      // Swap the finished back buffer in.
      if (c.ready) {
        destroyParts(c.ready.parts);
        c.ready = null;
      }
      const wasShown = this.shown.has(c);
      if (c.built) destroyParts(c.built.parts);
      c.built = { bucket: b.bucket, parts: b.parts, zoomFree: !b.baked };
      c.building = null;
      c.shown = false;
      if (wasShown) setPartsVisible(c, true);
    }
    return budget;
  }

  private flushMesh(c: Chunk, b: Build): void {
    const m = b.mesh?.finish();
    if (!m) return;
    m.visible = false;
    this.band(c.z).addChild(m);
    b.parts.push(m);
  }

  private destroyChunk(c: Chunk): void {
    if (c.built) destroyParts(c.built.parts);
    if (c.building) {
      destroyParts(c.building.parts);
    }
    if (c.ready) destroyParts(c.ready.parts);
    c.built = null;
    c.building = null;
    c.ready = null;
    this.shown.delete(c);
  }

  private evict(now: number): void {
    const keep = this.opts.evictMs ?? 8000;
    for (let k = 0; k < this.levels.length; k++) {
      const level = this.levels[k];
      if (!level || k === this.targetLevel || k === this.displayLevel) continue;
      for (const c of level.chunks.values()) {
        if (c.built && now - c.lastUsed > keep) this.destroyChunk(c);
      }
    }
  }

  // ---------- record internals ----------

  private makeRec(a: Annotation): Rec {
    const r = this.renderer(a.shape.type);
    const bounds = r.bounds(a.shape as never);
    this.maxDimension = Math.max(this.maxDimension, bounds.width, bounds.height);
    return {
      a,
      bounds,
      cost: r.cost?.(a.shape as never) ?? 8,
      chunked: false,
      cells: [],
      active: null,
    };
  }

  private drawSingle(g: Graphics, rec: Rec, state: AnnotationState, ctx: DrawContext): void {
    g.clear();
    if (state.hidden) return;
    const style = resolveStyle(this.styleFn(rec.a, state));
    if (!style.visible) return;
    ctx.state = state;
    this.renderer(rec.a.shape.type).draw(g, rec.a.shape as never, style, ctx);
  }

  private dropActive(rec: Rec): void {
    if (!rec.active) return;
    rec.active.g.destroy();
    rec.active = null;
    this.actives.delete(rec);
  }

  private dropHighlight(id: string): void {
    const h = this.highlights.get(id);
    if (!h) return;
    h.g.destroy();
    this.highlights.delete(id);
  }
}

function setPartsVisible(c: Chunk, on: boolean): void {
  if (c.shown === on || !c.built) return;
  for (const g of c.built.parts) g.visible = on;
  c.shown = on;
}

function dist(r: Rect, x: number, y: number): number {
  return Math.hypot(r.x + r.width / 2 - x, r.y + r.height / 2 - y);
}
