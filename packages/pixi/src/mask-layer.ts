import { downsampleTile } from '@annotix/core';
import type { MaskData, Rect, TileDirty } from '@annotix/core';
import { BufferImageSource, Color, Container, Sprite, Texture } from 'pixi.js';
import type { ColorSource } from 'pixi.js';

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
  private readonly solids = new Map<number, Solid>();
  private readonly unsubscribe: () => void;

  constructor(
    readonly mask: MaskData,
    style: MaskStyle,
    onDirty: () => void,
  ) {
    this.style = { alpha: 0.5, visible: true, ...style };
    const tileSize = mask.tileSize;
    this.scratch = new Uint8Array(tileSize * tileSize);
    this.block = new Uint8Array(Math.ceil(tileSize / 2) ** 2);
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
    for (const grid of this.grids()) {
      for (const cell of grid.cells.values()) if (cell.solid < 0 && cell.sprite) cell.dirty = 'all';
    }
  }

  solid(value: number): Texture {
    let solid = this.solids.get(value);
    if (!solid) {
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
      u32[0] = this.lut[value] ?? 0;
      solid = { texture: new Texture({ source }), source, u32 };
      this.solids.set(value, solid);
    }
    return solid.texture;
  }

  private buildLut(): void {
    const [red = 0, green = 0, blue = 0] = new Color(this.style.color).toUint8RgbArray();
    for (let value = 0; value < 256; value++) {
      const a = Math.min(1, (value / 255) * this.style.alpha * (this.emphasis ? 1.6 : 1));
      // Premultiplied RGBA, little-endian.
      this.lut[value] =
        ((Math.round(a * 255) << 24) |
          (Math.round(blue * a) << 16) |
          (Math.round(green * a) << 8) |
          Math.round(red * a)) >>>
        0;
    }
    for (const [value, solid] of this.solids) {
      solid.u32[0] = this.lut[value] ?? 0;
      solid.source.update();
    }
  }

  private markDirty(dirty: TileDirty[]): void {
    const mask = this.mask;
    for (const grid of this.grids()) {
      const columnCount = Math.ceil(mask.columns / grid.span);
      for (const region of dirty) {
        const cell = grid.cells.get(
          Math.floor(region.ty / grid.span) * columnCount + Math.floor(region.tx / grid.span),
        );
        if (!cell || cell.dirty === 'all') continue;
        // Solid or empty cells have no texture to patch.
        if (cell.solid >= 0 || !cell.sprite) {
          cell.dirty = 'all';
          continue;
        }
        cell.dirty ??= new Map();
        const k = mask.key(region.tx, region.ty);
        const rows = cell.dirty.get(k);
        if (!rows) cell.dirty.set(k, [region.minY, region.maxY]);
        else {
          rows[0] = Math.min(rows[0], region.minY);
          rows[1] = Math.max(rows[1], region.maxY);
        }
      }
    }
  }

  destroyGrid(grid: Grid): void {
    for (const cell of grid.cells.values()) dropSprite(cell);
    grid.cells.clear();
    grid.container.destroy({ children: true });
  }

  destroy(): void {
    this.unsubscribe();
    for (const grid of this.grids()) this.destroyGrid(grid);
    this.shown = null;
    this.staging = null;
    for (const solid of this.solids.values()) solid.texture.destroy(true);
    this.solids.clear();
    this.container.destroy({ children: true });
  }
}

/** Removes a cell's sprite; its texture too, unless it is a shared solid one. */
function dropSprite(cell: Cell): void {
  if (!cell.sprite) return;
  if (cell.solid < 0) cell.sprite.texture.destroy(true);
  cell.sprite.destroy();
  cell.sprite = null;
  cell.source = null;
  cell.u32 = null;
  cell.solid = -1;
}

/** Keys of the tiles present in a cell. */
function cellTiles(mask: MaskData, cx: number, cy: number, span: number): number[] {
  if (span === 1) return mask.hasTile(cx, cy) ? [mask.key(cx, cy)] : [];
  const tx0 = cx * span;
  const ty0 = cy * span;
  const tx1 = Math.min(mask.columns, tx0 + span);
  const ty1 = Math.min(mask.rows, ty0 + span);
  const out: number[] = [];
  if (mask.tileCount < (tx1 - tx0) * (ty1 - ty0)) {
    mask.forEachTileKey((tx, ty) => {
      if (tx >= tx0 && tx < tx1 && ty >= ty0 && ty < ty1) out.push(mask.key(tx, ty));
    });
  } else {
    for (let ty = ty0; ty < ty1; ty++) {
      for (let tx = tx0; tx < tx1; tx++) if (mask.hasTile(tx, ty)) out.push(mask.key(tx, ty));
    }
  }
  return out;
}

export interface MaskLayerOptions {
  /** Max texels converted per frame. */
  texelBudget: number;
}

/** Draws masks: uploads the visible tiles to textures and only the rows that changed. */
export class MaskLayer {
  readonly container = new Container({ label: 'annotix:masks' });
  private readonly views = new Map<string, MaskView>();
  stats = { masks: 0, tiles: 0, uploadedTexels: 0, rawBytes: 0, compressedBytes: 0 };
  private lastCompact = 0;
  private lastScale = Number.NaN;
  private lastScaleChange = 0;
  private compactTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private budget = 0;
  /** compact() ran out of time with idle tiles left: continue next frame. */
  private compactLeft = false;

  constructor(
    private readonly onDirty: () => void,
    private readonly options: MaskLayerOptions,
  ) {}

  add(id: string, mask: MaskData, style: MaskStyle): void {
    this.remove(id);
    const maskView = new MaskView(mask, style, this.onDirty);
    this.views.set(id, maskView);
    this.container.addChild(maskView.container);
    // The memory figures are stale now: recount on the next frame, not a second later (an idle
    // view may not render again for a while).
    this.lastCompact = 0;
    this.onDirty();
  }

  remove(id: string): void {
    const maskView = this.views.get(id);
    if (!maskView) return;
    maskView.destroy();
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
    const maskView = this.views.get(id);
    if (!maskView) return;
    if (flags.suppressed !== undefined) maskView.suppressed = flags.suppressed;
    if (flags.offset) maskView.container.position.set(flags.offset[0], flags.offset[1]);
    if (flags.emphasis !== undefined && flags.emphasis !== maskView.emphasis) {
      maskView.emphasis = flags.emphasis;
      maskView.setStyle({});
    }
    this.onDirty();
  }

  /** Brings a mask to the top of the mask stack. */
  raise(id: string): void {
    const maskView = this.views.get(id);
    if (maskView) this.container.addChild(maskView.container);
  }

  /** Sends a mask to the bottom of the mask stack. */
  lower(id: string): void {
    const maskView = this.views.get(id);
    if (maskView) this.container.addChildAt(maskView.container, 0);
  }

  clear(): void {
    if (this.compactTimer) clearTimeout(this.compactTimer);
    this.compactTimer = 0;
    for (const id of this.views.keys()) this.remove(id);
  }

  frame(view: { scale: number; bounds: Rect }): boolean {
    this.budget = this.options.texelBudget;
    let more = false;
    let tiles = 0;
    const now = performance.now();
    if (view.scale !== this.lastScale) {
      this.lastScale = view.scale;
      this.lastScaleChange = now;
    }
    // Mid-zoom, keep the current grid (the GPU scales it) and only resample once settled.
    const zooming = now - this.lastScaleChange < 150;
    for (const maskView of this.views.values()) {
      maskView.container.visible = maskView.style.visible && !maskView.suppressed;
      if (!maskView.container.visible) continue;
      const tileSize = maskView.mask.tileSize;
      // A shifted mask (drag preview) shows other tiles: look them up in mask coordinates.
      const ox = maskView.container.x;
      const oy = maskView.container.y;
      const bounds =
        ox || oy ? { ...view.bounds, x: view.bounds.x - ox, y: view.bounds.y - oy } : view.bounds;
      // ~1 texel per screen px in power-of-two steps; zoomed out, cells group tiles so a
      // texture stays about CELL² texels.
      const factor = Math.min(tileSize, 2 ** Math.max(0, Math.floor(Math.log2(1 / view.scale))));
      const span = 2 ** Math.max(0, Math.round(Math.log2((factor * CELL) / tileSize)));
      const fits = (grid: Grid | null) =>
        grid !== null && grid.factor === factor && grid.span === span;

      maskView.shown ??= this.createGrid(maskView, factor, span, true);
      if (!this.updateGrid(maskView, maskView.shown, bounds)) more = true;
      if (fits(maskView.shown)) {
        if (maskView.staging) maskView.destroyGrid(maskView.staging);
        maskView.staging = null;
      } else if (zooming) {
        more = true;
      } else {
        let { staging } = maskView;
        if (!staging || !fits(staging)) {
          if (staging) maskView.destroyGrid(staging);
          staging = this.createGrid(maskView, factor, span, false);
          maskView.staging = staging;
        }
        if (this.updateGrid(maskView, staging, bounds)) {
          maskView.destroyGrid(maskView.shown);
          staging.container.visible = true;
          maskView.shown = staging;
          maskView.staging = null;
        } else {
          more = true;
        }
      }
      for (const cell of maskView.shown.cells.values()) if (cell.sprite) tiles++;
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
      for (const maskView of this.views.values()) {
        if (maskView.mask.compact(2000, Math.max(0, until - performance.now())))
          this.compactLeft = true;
        const memory = maskView.mask.memory();
        rawBytes += memory.rawBytes;
        compressedBytes += memory.compressedBytes;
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
      uploadedTexels: this.options.texelBudget - this.budget,
      rawBytes,
      compressedBytes,
    };
    return more;
  }

  private createGrid(maskView: MaskView, factor: number, span: number, visible: boolean): Grid {
    const container = new Container({ label: 'annotix:mask-grid', visible });
    maskView.container.addChild(container);
    return { factor, span, container, cells: new Map() };
  }

  /** Builds and patches the cells in view. False if the budget ran out first. */
  private updateGrid(maskView: MaskView, grid: Grid, bounds: Rect): boolean {
    const mask = maskView.mask;
    const cellSize = grid.span * mask.tileSize;
    const columnCount = Math.ceil(mask.columns / grid.span);
    const rowCount = Math.ceil(mask.rows / grid.span);
    const cx0 = Math.max(0, Math.floor(bounds.x / cellSize) - 1);
    const cy0 = Math.max(0, Math.floor(bounds.y / cellSize) - 1);
    const cx1 = Math.min(columnCount - 1, Math.floor((bounds.x + bounds.width) / cellSize) + 1);
    const cy1 = Math.min(rowCount - 1, Math.floor((bounds.y + bounds.height) / cellSize) + 1);
    for (const [k, cell] of grid.cells) {
      const cx = k % columnCount;
      const cy = Math.floor(k / columnCount);
      if (cx < cx0 || cx > cx1 || cy < cy0 || cy > cy1) {
        dropSprite(cell);
        grid.cells.delete(k);
      }
    }
    let complete = true;
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const k = cy * columnCount + cx;
        let cell = grid.cells.get(k);
        if (cell && !cell.dirty) continue;
        if (this.budget <= 0) {
          complete = false;
          continue;
        }
        if (!cell) {
          cell = { sprite: null, source: null, u32: null, solid: -1, dirty: 'all' };
          grid.cells.set(k, cell);
        }
        // A single tile that became solid or empty: rebuild, to share the solid texture.
        if (
          cell.dirty !== 'all' &&
          grid.span === 1 &&
          (!mask.hasTile(cx, cy) || mask.tileFill(cx, cy) !== undefined)
        )
          cell.dirty = 'all';
        this.budget -=
          cell.dirty === 'all'
            ? this.build(maskView, grid, cell, cx, cy)
            : this.patch(maskView, grid, cell);
        cell.dirty = null;
      }
    }
    return complete;
  }

  /** Rebuilds a cell from scratch. Returns its cost in texels. */
  private build(maskView: MaskView, grid: Grid, cell: Cell, cx: number, cy: number): number {
    const mask = maskView.mask;
    const tileSize = mask.tileSize;
    const span = grid.span;
    const cellSize = span * tileSize;
    const keys = cellTiles(mask, cx, cy, span);
    const lookups = Math.min(span * span, mask.tileCount);
    if (keys.length === 0) {
      dropSprite(cell);
      return lookups;
    }
    // Every tile present and one uniform value: a stretched 1×1 texture.
    let solid = keys.length === span * span ? mask.tileFill(cx * span, cy * span) : undefined;
    if (solid !== undefined) {
      for (const k of keys) {
        if (mask.tileFill(k % mask.columns, Math.floor(k / mask.columns)) !== solid) {
          solid = undefined;
          break;
        }
      }
    }
    if (solid !== undefined) {
      if (cell.solid !== solid) {
        dropSprite(cell);
        cell.sprite = this.place(maskView.solid(solid), grid, cx, cy, cellSize);
        cell.solid = solid;
      }
      return lookups + 1;
    }
    const b = Math.max(1, Math.floor(tileSize / grid.factor));
    const size = span * b;
    if (!cell.u32 || cell.source?.width !== size) {
      dropSprite(cell);
      const rgba = new Uint8Array(size * size * 4);
      const source = new BufferImageSource({
        resource: rgba,
        width: size,
        height: size,
        format: 'rgba8unorm',
        alphaMode: 'premultiplied-alpha',
        scaleMode: grid.factor === 1 ? 'nearest' : 'linear',
      });
      cell.sprite = this.place(new Texture({ source }), grid, cx, cy, cellSize);
      cell.source = source;
      cell.u32 = new Uint32Array(rgba.buffer);
    } else {
      cell.u32.fill(0);
    }
    for (const k of keys)
      this.writeBlock(
        maskView,
        grid,
        cell,
        k % mask.columns,
        Math.floor(k / mask.columns),
        0,
        tileSize,
      );
    cell.source?.update();
    return lookups + size * size;
  }

  /** Redraws the changed rows of a cell's tiles. Returns its cost in texels. */
  private patch(maskView: MaskView, grid: Grid, cell: Cell): number {
    const mask = maskView.mask;
    if (!(cell.dirty instanceof Map)) return 0;
    let cost = 0;
    const b = Math.max(1, Math.floor(mask.tileSize / grid.factor));
    for (const [k, [y0, y1]] of cell.dirty) {
      this.writeBlock(maskView, grid, cell, k % mask.columns, Math.floor(k / mask.columns), y0, y1);
      cost += b * Math.max(1, Math.ceil((y1 - y0) / grid.factor));
    }
    cell.source?.update();
    return cost;
  }

  private place(texture: Texture, grid: Grid, cx: number, cy: number, cellSize: number): Sprite {
    const sprite = new Sprite(texture);
    sprite.x = cx * cellSize;
    sprite.y = cy * cellSize;
    sprite.width = cellSize;
    sprite.height = cellSize;
    grid.container.addChild(sprite);
    return sprite;
  }

  /** Colors one tile's block of a cell texture, for tile-local rows [y0, y1). */
  private writeBlock(
    maskView: MaskView,
    grid: Grid,
    cell: Cell,
    tx: number,
    ty: number,
    y0: number,
    y1: number,
  ): void {
    const out = cell.u32;
    if (!out) return;
    const mask = maskView.mask;
    const tileSize = mask.tileSize;
    const factor = grid.factor;
    const b = Math.max(1, Math.floor(tileSize / factor));
    const stride = grid.span * b;
    const ox = (tx % grid.span) * b;
    const oy = (ty % grid.span) * b;
    const r0 = Math.max(0, Math.floor(y0 / factor));
    const r1 = Math.min(b, Math.ceil(y1 / factor));
    const lut = maskView.lut;
    const fill = mask.tileFill(tx, ty);
    if (fill !== undefined || !mask.hasTile(tx, ty)) {
      const color = fill === undefined ? 0 : (lut[fill] ?? 0);
      for (let row = r0; row < r1; row++) {
        const i = (oy + row) * stride + ox;
        out.fill(color, i, i + b);
      }
      return;
    }
    if (factor === 1) {
      const data = mask.readTile(tx, ty, maskView.scratch);
      if (!data) return;
      for (let i = r0 * tileSize, end = r1 * tileSize; i < end; i++)
        out[i] = lut[data[i] ?? 0] ?? 0;
      return;
    }
    const thumb = mask.thumbSize;
    if (b > thumb) {
      const data = mask.readTile(tx, ty, maskView.scratch);
      if (!data) return;
      const small = downsampleTile(data, tileSize, factor, maskView.block, [r0, r1]);
      for (let row = r0; row < r1; row++) {
        const start = (oy + row) * stride + ox;
        for (let x = 0, from = row * b; x < b; x++, from++)
          out[start + x] = lut[small[from] ?? 0] ?? 0;
      }
      return;
    }
    // Far out: from the tile's cached thumbnail, no decoding.
    const texels = mask.tileThumb(tx, ty);
    if (!texels) return;
    const k = Math.max(1, Math.floor(thumb / b));
    for (let line = 0; line < b; line++) {
      const start = (oy + line) * stride + ox;
      for (let x = 0; x < b; x++) {
        let value = 0;
        for (let j = 0; j < k; j++) {
          const row = (line * k + j) * thumb + x * k;
          for (let i = 0; i < k; i++) {
            if ((texels[row + i] ?? 0) > value) value = texels[row + i] ?? 0;
          }
        }
        out[start + x] = lut[value] ?? 0;
      }
    }
  }
}
