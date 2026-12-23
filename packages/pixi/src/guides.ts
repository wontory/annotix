import type { Point, Rect, Size, ViewTransform } from '@annotix/core';
import { Container, Graphics } from 'pixi.js';

export interface GuideLine {
  color?: number;
  alpha?: number;
}

export interface GuideOptions {
  /** Lines between image pixels once a pixel is at least `minScale` screen px (default 8). */
  pixelGrid?: boolean | (GuideLine & { minScale?: number });
  /** Regular grid every `spacing` image px (fades out when lines get closer than 8 screen px). */
  grid?: false | (GuideLine & { spacing: number });
  /** Full-height/width lines through the pointer. */
  crosshair?: boolean | GuideLine;
}

/** Built-in viewing aids. Cheap: only visible lines are drawn, and only when the view changes. */
export class GuideLayer {
  /** World space (image px), between the image and the labels. */
  readonly world = new Container({ label: 'annotix:guides' });
  /** Screen space, on top. */
  readonly screen = new Container({ label: 'annotix:crosshair' });
  private gridG = new Graphics();
  private crossG = new Graphics();
  private opts: GuideOptions = {};
  private key = '';
  private pointer: Point | null = null;
  private gridDrawn = false;
  private crossDrawn = false;

  constructor() {
    this.world.addChild(this.gridG);
    this.screen.addChild(this.crossG);
  }

  set(opts: GuideOptions): void {
    this.opts = { ...opts };
    this.key = '';
  }

  get(): GuideOptions {
    return { ...this.opts };
  }

  setPointer(p: Point | null): void {
    this.pointer = p;
  }

  frame(t: ViewTransform, size: Size, view: Rect): void {
    const o = this.opts;
    // Draw a padded area snapped to half-view steps: panning reuses it until the view leaves it.
    const step = Math.max(view.width, view.height) / 2;
    const visible: Rect = {
      x: Math.floor(view.x / step) * step - step,
      y: Math.floor(view.y / step) * step - step,
      width:
        Math.ceil((view.x + view.width) / step) * step -
        Math.floor(view.x / step) * step +
        step * 2,
      height:
        Math.ceil((view.y + view.height) / step) * step -
        Math.floor(view.y / step) * step +
        step * 2,
    };
    const pg = typeof o.pixelGrid === 'object' ? o.pixelGrid : {};
    const gridOn = !!o.grid && o.grid.spacing > 0 && o.grid.spacing * t.scale >= 8;
    const pixelOn = !!o.pixelGrid && t.scale >= (pg.minScale ?? 8);
    if (!gridOn && !pixelOn) {
      // Nothing to show at this zoom: leave the Graphics alone (no per-frame GPU rebuild).
      if (this.gridDrawn) this.gridG.clear();
      this.gridDrawn = false;
      this.key = '';
    }
    // Grid lines are in image space: redraw only when the visible range or zoom changes.
    const key =
      !gridOn && !pixelOn
        ? ''
        : `${t.scale.toPrecision(4)}|${Math.floor(visible.x)}|${Math.floor(visible.y)}|${Math.ceil(visible.width)}|${Math.ceil(visible.height)}|${JSON.stringify(o.pixelGrid)}|${JSON.stringify(o.grid)}`;
    if (key && key !== this.key) {
      this.key = key;
      this.gridDrawn = true;
      const g = this.gridG.clear();
      const px = 1 / t.scale;
      const lines = (spacing: number, line: GuideLine, defAlpha: number) => {
        const x0 = Math.ceil(visible.x / spacing) * spacing;
        const y0 = Math.ceil(visible.y / spacing) * spacing;
        const x1 = visible.x + visible.width;
        const y1 = visible.y + visible.height;
        for (let x = x0; x <= x1; x += spacing) g.moveTo(x, visible.y).lineTo(x, y1);
        for (let y = y0; y <= y1; y += spacing) g.moveTo(visible.x, y).lineTo(x1, y);
        g.stroke({ color: line.color ?? 0xffffff, alpha: line.alpha ?? defAlpha, width: px });
      };
      if (o.grid && o.grid.spacing > 0) {
        const screenStep = o.grid.spacing * t.scale;
        if (screenStep >= 8)
          lines(o.grid.spacing, o.grid, Math.min(0.35, (screenStep - 8) / 40 + 0.1));
      }
      if (o.pixelGrid) {
        const pix = typeof o.pixelGrid === 'object' ? o.pixelGrid : {};
        const min = pix.minScale ?? 8;
        if (t.scale >= min) lines(1, pix, Math.min(0.3, ((t.scale - min) / min) * 0.3 + 0.08));
      }
    }
    if (!(o.crosshair && this.pointer)) {
      if (this.crossDrawn) this.crossG.clear();
      this.crossDrawn = false;
      return;
    }
    this.crossDrawn = true;
    const c = this.crossG.clear();
    {
      const line = typeof o.crosshair === 'object' ? o.crosshair : {};
      const [x, y] = this.pointer;
      c.moveTo(0, y + 0.5)
        .lineTo(size.width, y + 0.5)
        .moveTo(x + 0.5, 0)
        .lineTo(x + 0.5, size.height)
        .stroke({ color: line.color ?? 0xffffff, alpha: line.alpha ?? 0.5, width: 1 });
    }
  }
}
