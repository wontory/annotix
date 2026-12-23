import type { MaskData, Rect, TileDirty } from '@annotix/core';
import { downsampleTile } from '@annotix/core';
import { BufferImageSource, Color, type ColorSource, Container, Sprite, Texture } from 'pixi.js';

export interface MaskStyle {
  color: ColorSource;
  /** 0–1, multiplied with the mask value. Default 0.5. */
  alpha?: number;
  visible?: boolean;
}

/** Texels per side of a zoomed-out cell texture. */
const CELL = 128;

/**
 * One texture covering G×G mask tiles. At full zoom a cell is one tile; zoomed out, cells
 * group more tiles so the texture stays about CELL² texels and the sprite count stays at
 * a few hundred, however big the mask is.
 */
interface Cell {
  sprite: Sprite | null;
  source: BufferImageSource | null;
  u32: Uint32Array | null;
  /** Value of a cell drawn with the shared 1×1 texture for it; -1 otherwise. */
  solid: number;
  /** Changed tiles (key → tile-local rows [min, max)) since the last upload. 'all' = rebuild. */
  dirty: Map<number, [number, number]> | 'all' | null;
}

/** Cells for one resolution. Two exist while a new resolution is built in the background. */
interface Grid {
  /** Downsample factor (image px per texel). */
  factor: number;
  /** Tiles per cell side. */
  span: number;
  container: Container;
  cells: Map<number, Cell>;
}

interface Solid {
  texture: Texture;
  source: BufferImageSource;
  u32: Uint32Array;
}

class MaskView {
  readonly container = new Container({ label: 'annotix:mask' });
  /** The grid on screen. */
  shown: Grid | null = null;
  /** A grid at the new resolution, built hidden and swapped in once complete (no flicker). */
  staging: Grid | null = null;
  lut = new Uint32Array(256);
  /** Decode buffer for compressed tiles, so rendering never keeps them decompressed. */
  readonly scratch: Uint8Array;
  /** Downsampled values of one tile. */
  readonly block: Uint8Array;
  style: Required<MaskStyle>;
  /** Hidden by the engine (its mask annotation was removed or hidden), independent of `style.visible`. */
  suppressed = false;
  /** Drawn more opaque (its mask annotation is selected/hovered). */
  emphasis = false;
  /**
   * One 1×1 texture per value for solid cells: over a big painted area there are many of
   * them, and sharing a texture lets them batch into a few draw calls.
   */
  private solids = new Map<number, Solid>();
  private unsubscribe: () => void;

  constructor(
    readonly id: string,
    readonly mask: MaskData,
    style: MaskStyle,
    onDirty: () => void,
  ) {
    this.style = { alpha: 0.5, visible: true, ...style };
    const ts = mask.tileSize;
    this.scratch = new Uint8Array(ts * ts);
    this.block = new Uint8Array(Math.ceil(ts / 2) ** 2);
    this.buildLut();
    this.unsubscribe = mask.onChange((dirty) => {
      this.markDirty(dirty);
      onDirty();
    });
  }

  grids(): Grid[] {
    const out: Grid[] = [];
    if (this.shown) out.push(this.shown);
    if (this.staging) out.push(this.staging);
    return out;
  }

  setStyle(style: Partial<MaskStyle>): void {
    this.style = { ...this.style, ...style };
    this.buildLut();
    for (const g of this.grids())
      for (const c of g.cells.values()) if (c.solid < 0 && c.sprite) c.dirty = 'all';
  }

  solid(value: number): Texture {
    let sd = this.solids.get(value);
    if (!sd) {
      const rgba = new Uint8Array(4);
      const source = new BufferImageSource({
        resource: rgba,
        width: 1,
        height: 1,
        format: 'rgba8unorm',
        alphaMode: 'premultiplied-alpha',
        scaleMode: 'nearest',
      });
      const u32 = new Uint32Array(rgba.buffer);
      u32[0] = this.lut[value] as number;
      sd = { texture: new Texture({ source }), source, u32 };
      this.solids.set(value, sd);
    }
    return sd.texture;
  }

  private buildLut(): void {
    const [r = 0, g = 0, b = 0] = new Color(this.style.color).toUint8RgbArray();
    for (let v = 0; v < 256; v++) {
      const a = Math.min(1, (v / 255) * this.style.alpha * (this.emphasis ? 1.6 : 1));
      // Premultiplied RGBA, little-endian.
      this.lut[v] =
        ((Math.round(a * 255) << 24) |
          (Math.round(b * a) << 16) |
          (Math.round(g * a) << 8) |
          Math.round(r * a)) >>>
        0;
    }
    for (const [v, sd] of this.solids) {
      sd.u32[0] = this.lut[v] as number;
      sd.source.update();
    }
  }

  private markDirty(dirty: TileDirty[]): void {
    const m = this.mask;
    for (const g of this.grids()) {
      const ncols = Math.ceil(m.cols / g.span);
      for (const d of dirty) {
        const c = g.cells.get(Math.floor(d.ty / g.span) * ncols + Math.floor(d.tx / g.span));
        if (!c || c.dirty === 'all') continue;
        // Solid or empty cells have no texture to patch.
        if (c.solid >= 0 || !c.sprite) {
          c.dirty = 'all';
          continue;
        }
        c.dirty ??= new Map();
        const k = m.key(d.tx, d.ty);
        const rows = c.dirty.get(k);
        if (!rows) c.dirty.set(k, [d.minY, d.maxY]);
        else {
          rows[0] = Math.min(rows[0], d.minY);
          rows[1] = Math.max(rows[1], d.maxY);
        }
      }
    }
  }

  destroyGrid(g: Grid): void {
    for (const c of g.cells.values()) dropSprite(c);
    g.cells.clear();
    g.container.destroy({ children: true });
  }

  destroy(): void {
    this.unsubscribe();
    for (const g of this.grids()) this.destroyGrid(g);
    this.shown = null;
    this.staging = null;
    for (const sd of this.solids.values()) sd.texture.destroy(true);
    this.solids.clear();
    this.container.destroy({ children: true });
  }
}

/** Removes a cell's sprite; its texture too, unless it is a shared solid one. */
function dropSprite(c: Cell): void {
  if (!c.sprite) return;
  if (c.solid < 0) c.sprite.texture.destroy(true);
  c.sprite.destroy();
  c.sprite = null;
  c.source = null;
  c.u32 = null;
  c.solid = -1;
}

/** Keys of the tiles present in a cell. */
function cellTiles(m: MaskData, cx: number, cy: number, span: number): number[] {
  if (span === 1) return m.hasTile(cx, cy) ? [m.key(cx, cy)] : [];
  const tx0 = cx * span;
  const ty0 = cy * span;
  const tx1 = Math.min(m.cols, tx0 + span);
  const ty1 = Math.min(m.rows, ty0 + span);
  const out: number[] = [];
  if (m.tileCount < (tx1 - tx0) * (ty1 - ty0)) {
    m.forEachTileKey((tx, ty) => {
      if (tx >= tx0 && tx < tx1 && ty >= ty0 && ty < ty1) out.push(m.key(tx, ty));
    });
  } else {
    for (let ty = ty0; ty < ty1; ty++)
      for (let tx = tx0; tx < tx1; tx++) if (m.hasTile(tx, ty)) out.push(m.key(tx, ty));
  }
  return out;
}

export interface MaskLayerOptions {
  /** Max texels converted per frame. */
  texelBudget: number;
}

export class MaskLayer {
  readonly container = new Container({ label: 'annotix:masks' });
  private views = new Map<string, MaskView>();
  stats = { masks: 0, tiles: 0, uploadedTexels: 0, rawBytes: 0, compressedBytes: 0 };
  private lastCompact = 0;
  private lastScale = Number.NaN;
  private lastScaleChange = 0;
  private compactTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private budget = 0;
  /** compact() ran out of time with idle tiles left: continue next frame. */
  private compactLeft = false;

  constructor(
    private onDirty: () => void,
    private opts: MaskLayerOptions,
  ) {}

  add(id: string, mask: MaskData, style: MaskStyle): void {
    this.remove(id);
    const v = new MaskView(id, mask, style, this.onDirty);
    this.views.set(id, v);
    this.container.addChild(v.container);
    // The memory figures are stale now: recount on the next frame, not a second later (an idle
    // view may not render again for a while).
    this.lastCompact = 0;
    this.onDirty();
  }

  remove(id: string): void {
    const v = this.views.get(id);
    if (!v) return;
    v.destroy();
    this.views.delete(id);
    this.lastCompact = 0;
    this.onDirty();
  }

  get(id: string): MaskData | undefined {
    return this.views.get(id)?.mask;
  }

  ids(): string[] {
    return [...this.views.keys()];
  }

  setStyle(id: string, style: Partial<MaskStyle>): void {
    this.views.get(id)?.setStyle(style);
    this.onDirty();
  }

  /** Engine-driven display flags for masks that back a mask annotation. */
  setFlags(
    id: string,
    flags: { suppressed?: boolean; emphasis?: boolean; offset?: readonly [number, number] },
  ): void {
    const v = this.views.get(id);
    if (!v) return;
    if (flags.suppressed !== undefined) v.suppressed = flags.suppressed;
    if (flags.offset) v.container.position.set(flags.offset[0], flags.offset[1]);
    if (flags.emphasis !== undefined && flags.emphasis !== v.emphasis) {
      v.emphasis = flags.emphasis;
      v.setStyle({});
    }
    this.onDirty();
  }

  /** Bring a mask to the top of the mask stack. */
  raise(id: string): void {
    const v = this.views.get(id);
    if (v) this.container.addChild(v.container);
  }

  /** Send a mask to the bottom of the mask stack. */
  lower(id: string): void {
    const v = this.views.get(id);
    if (v) this.container.addChildAt(v.container, 0);
  }

  clear(): void {
    if (this.compactTimer) clearTimeout(this.compactTimer);
    this.compactTimer = 0;
    for (const id of Array.from(this.views.keys())) this.remove(id);
  }

  frame(view: { scale: number; bounds: Rect }): boolean {
    this.budget = this.opts.texelBudget;
    let more = false;
    let tiles = 0;
    const now = performance.now();
    if (view.scale !== this.lastScale) {
      this.lastScale = view.scale;
      this.lastScaleChange = now;
    }
    // Mid-zoom, keep the current grid (the GPU scales it) and only resample once settled.
    const zooming = now - this.lastScaleChange < 150;
    for (const mv of this.views.values()) {
      mv.container.visible = mv.style.visible && !mv.suppressed;
      if (!mv.container.visible) continue;
      const ts = mv.mask.tileSize;
      // A shifted mask (drag preview) shows other tiles: look them up in mask coordinates.
      const ox = mv.container.x;
      const oy = mv.container.y;
      const bounds =
        ox || oy ? { ...view.bounds, x: view.bounds.x - ox, y: view.bounds.y - oy } : view.bounds;
      // ~1 texel per screen px in power-of-two steps; zoomed out, cells group tiles so a
      // texture stays about CELL² texels.
      const factor = Math.min(ts, 2 ** Math.max(0, Math.floor(Math.log2(1 / view.scale))));
      const span = 2 ** Math.max(0, Math.round(Math.log2((factor * CELL) / ts)));
      const fits = (g: Grid | null) => !!g && g.factor === factor && g.span === span;

      mv.shown ??= this.createGrid(mv, factor, span, true);
      if (!this.updateGrid(mv, mv.shown, bounds)) more = true;
      if (fits(mv.shown)) {
        if (mv.staging) mv.destroyGrid(mv.staging);
        mv.staging = null;
      } else if (zooming) {
        more = true;
      } else {
        if (!fits(mv.staging)) {
          if (mv.staging) mv.destroyGrid(mv.staging);
          mv.staging = this.createGrid(mv, factor, span, false);
        }
        const staging = mv.staging as Grid;
        if (this.updateGrid(mv, staging, bounds)) {
          mv.destroyGrid(mv.shown);
          staging.container.visible = true;
          mv.shown = staging;
          mv.staging = null;
        } else more = true;
      }
      for (const c of mv.shown.cells.values()) if (c.sprite) tiles++;
    }
    // Recompress tiles nobody touched for a while (cheap, about once a second).
    let { rawBytes, compressedBytes } = this.stats;
    if (now - this.lastCompact > 1000 || this.compactLeft) {
      this.lastCompact = now;
      rawBytes = 0;
      compressedBytes = 0;
      // A few ms per frame: after a big stroke hundreds of tiles wait, spread them out.
      const until = performance.now() + 3;
      this.compactLeft = false;
      for (const mv of this.views.values()) {
        if (mv.mask.compact(2000, Math.max(0, until - performance.now()))) this.compactLeft = true;
        const mem = mv.mask.memory();
        rawBytes += mem.rawBytes;
        compressedBytes += mem.compressedBytes;
      }
      if (this.compactLeft) more = true;
      // Come back later (without rendering every frame) while something is left to compress.
      else if (rawBytes > 0 && !this.compactTimer) {
        this.compactTimer = setTimeout(() => {
          this.compactTimer = 0;
          this.onDirty();
        }, 1100);
      }
    }
    this.stats = {
      masks: this.views.size,
      tiles,
      uploadedTexels: this.opts.texelBudget - this.budget,
      rawBytes,
      compressedBytes,
    };
    return more;
  }

  private createGrid(mv: MaskView, factor: number, span: number, visible: boolean): Grid {
    const container = new Container({ label: 'annotix:mask-grid', visible });
    mv.container.addChild(container);
    return { factor, span, container, cells: new Map() };
  }

  /** Builds and patches the cells in view. False if the budget ran out first. */
  private updateGrid(mv: MaskView, g: Grid, bounds: Rect): boolean {
    const m = mv.mask;
    const cs = g.span * m.tileSize;
    const ncols = Math.ceil(m.cols / g.span);
    const nrows = Math.ceil(m.rows / g.span);
    const cx0 = Math.max(0, Math.floor(bounds.x / cs) - 1);
    const cy0 = Math.max(0, Math.floor(bounds.y / cs) - 1);
    const cx1 = Math.min(ncols - 1, Math.floor((bounds.x + bounds.width) / cs) + 1);
    const cy1 = Math.min(nrows - 1, Math.floor((bounds.y + bounds.height) / cs) + 1);
    for (const [k, c] of g.cells) {
      const cx = k % ncols;
      const cy = Math.floor(k / ncols);
      if (cx < cx0 || cx > cx1 || cy < cy0 || cy > cy1) {
        dropSprite(c);
        g.cells.delete(k);
      }
    }
    let complete = true;
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const k = cy * ncols + cx;
        let c = g.cells.get(k);
        if (c && !c.dirty) continue;
        if (this.budget <= 0) {
          complete = false;
          continue;
        }
        if (!c) {
          c = { sprite: null, source: null, u32: null, solid: -1, dirty: 'all' };
          g.cells.set(k, c);
        }
        // A single tile that became solid or empty: rebuild, to share the solid texture.
        if (
          c.dirty !== 'all' &&
          g.span === 1 &&
          (!m.hasTile(cx, cy) || m.tileFill(cx, cy) !== undefined)
        )
          c.dirty = 'all';
        this.budget -= c.dirty === 'all' ? this.build(mv, g, c, cx, cy) : this.patch(mv, g, c);
        c.dirty = null;
      }
    }
    return complete;
  }

  /** Rebuilds a cell from scratch. Returns its cost in texels. */
  private build(mv: MaskView, g: Grid, c: Cell, cx: number, cy: number): number {
    const m = mv.mask;
    const ts = m.tileSize;
    const span = g.span;
    const cs = span * ts;
    const keys = cellTiles(m, cx, cy, span);
    const lookups = Math.min(span * span, m.tileCount);
    if (keys.length === 0) {
      dropSprite(c);
      return lookups;
    }
    // Every tile present and one uniform value: a stretched 1×1 texture.
    let solid = keys.length === span * span ? m.tileFill(cx * span, cy * span) : undefined;
    if (solid !== undefined) {
      for (const k of keys) {
        if (m.tileFill(k % m.cols, Math.floor(k / m.cols)) !== solid) {
          solid = undefined;
          break;
        }
      }
    }
    if (solid !== undefined) {
      if (c.solid !== solid) {
        dropSprite(c);
        c.sprite = this.place(mv.solid(solid), g, cx, cy, cs);
        c.solid = solid;
      }
      return lookups + 1;
    }
    const b = Math.max(1, Math.floor(ts / g.factor));
    const size = span * b;
    if (!c.u32 || c.source?.width !== size) {
      dropSprite(c);
      const rgba = new Uint8Array(size * size * 4);
      const source = new BufferImageSource({
        resource: rgba,
        width: size,
        height: size,
        format: 'rgba8unorm',
        alphaMode: 'premultiplied-alpha',
        scaleMode: g.factor === 1 ? 'nearest' : 'linear',
      });
      c.sprite = this.place(new Texture({ source }), g, cx, cy, cs);
      c.source = source;
      c.u32 = new Uint32Array(rgba.buffer);
    } else c.u32.fill(0);
    for (const k of keys) this.writeBlock(mv, g, c, k % m.cols, Math.floor(k / m.cols), 0, ts);
    c.source?.update();
    return lookups + size * size;
  }

  /** Redraws the changed rows of a cell's tiles. Returns its cost in texels. */
  private patch(mv: MaskView, g: Grid, c: Cell): number {
    const m = mv.mask;
    if (!(c.dirty instanceof Map)) return 0;
    let cost = 0;
    const b = Math.max(1, Math.floor(m.tileSize / g.factor));
    for (const [k, [y0, y1]] of c.dirty) {
      this.writeBlock(mv, g, c, k % m.cols, Math.floor(k / m.cols), y0, y1);
      cost += b * Math.max(1, Math.ceil((y1 - y0) / g.factor));
    }
    c.source?.update();
    return cost;
  }

  private place(texture: Texture, g: Grid, cx: number, cy: number, cs: number): Sprite {
    const sprite = new Sprite(texture);
    sprite.x = cx * cs;
    sprite.y = cy * cs;
    sprite.width = cs;
    sprite.height = cs;
    g.container.addChild(sprite);
    return sprite;
  }

  /** Colors one tile's block of a cell texture, for tile-local rows [y0, y1). */
  private writeBlock(
    mv: MaskView,
    g: Grid,
    c: Cell,
    tx: number,
    ty: number,
    y0: number,
    y1: number,
  ): void {
    const out = c.u32;
    if (!out) return;
    const m = mv.mask;
    const ts = m.tileSize;
    const f = g.factor;
    const b = Math.max(1, Math.floor(ts / f));
    const stride = g.span * b;
    const ox = (tx % g.span) * b;
    const oy = (ty % g.span) * b;
    const r0 = Math.max(0, Math.floor(y0 / f));
    const r1 = Math.min(b, Math.ceil(y1 / f));
    const lut = mv.lut;
    const fill = m.tileFill(tx, ty);
    if (fill !== undefined || !m.hasTile(tx, ty)) {
      const color = fill === undefined ? 0 : (lut[fill] as number);
      for (let r = r0; r < r1; r++) {
        const i = (oy + r) * stride + ox;
        out.fill(color, i, i + b);
      }
      return;
    }
    if (f === 1) {
      const data = m.readTile(tx, ty, mv.scratch) as Uint8Array;
      for (let i = r0 * ts, end = r1 * ts; i < end; i++) out[i] = lut[data[i] as number] as number;
      return;
    }
    const thumb = m.thumbSize;
    if (b > thumb) {
      const data = m.readTile(tx, ty, mv.scratch) as Uint8Array;
      const small = downsampleTile(data, ts, f, mv.block, [r0, r1]);
      for (let r = r0; r < r1; r++) {
        const o = (oy + r) * stride + ox;
        for (let x = 0, s = r * b; x < b; x++, s++) out[o + x] = lut[small[s] as number] as number;
      }
      return;
    }
    // Far out: from the tile's cached thumbnail, no decoding.
    const t = m.tileThumb(tx, ty) as Uint8Array;
    const k = Math.max(1, Math.floor(thumb / b));
    for (let r = 0; r < b; r++) {
      const o = (oy + r) * stride + ox;
      for (let x = 0; x < b; x++) {
        let v = 0;
        for (let j = 0; j < k; j++) {
          const row = (r * k + j) * thumb + x * k;
          for (let i = 0; i < k; i++) if ((t[row + i] as number) > v) v = t[row + i] as number;
        }
        out[o + x] = lut[v] as number;
      }
    }
  }
}
