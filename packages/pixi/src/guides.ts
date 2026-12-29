import type { Point, Rect, Size, ViewTransform } from '@annotix/core';
import { Container, Graphics } from 'pixi.js';

export interface GuideLine {
  color?: number;
  alpha?: number;
}

export interface GuideOptions {
  /** Lines between image pixels once a pixel is at least `minScale` screen px. Default 8. */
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
  private readonly gridGraphics = new Graphics();
  private readonly crosshairGraphics = new Graphics();
  private options: GuideOptions = {};
  private key = '';
  private pointer: Point | undefined;
  private gridDrawn = false;
  private crosshairDrawn = false;

  constructor() {
    this.world.addChild(this.gridGraphics);
    this.screen.addChild(this.crosshairGraphics);
  }

  set(options: GuideOptions): void {
    this.options = { ...options };
    this.key = '';
  }

  get(): GuideOptions {
    return { ...this.options };
  }

  setPointer(point: Point | undefined): void {
    this.pointer = point;
  }

  frame(transform: ViewTransform, size: Size, view: Rect): void {
    const options = this.options;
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
    const pixelGrid = typeof options.pixelGrid === 'object' ? options.pixelGrid : {};
    const minPixelScale = pixelGrid.minScale ?? 8;
    const spacing = options.grid ? options.grid.spacing : 0;
    const gridOn = spacing > 0 && spacing * transform.scale >= 8;
    const pixelOn = Boolean(options.pixelGrid) && transform.scale >= minPixelScale;
    if (!gridOn && !pixelOn) {
      // Nothing to show at this zoom: leave the Graphics alone (no per-frame GPU rebuild).
      if (this.gridDrawn) this.gridGraphics.clear();
      this.gridDrawn = false;
      this.key = '';
    }
    // Grid lines are in image space: redraw only when the visible range or zoom changes.
    const key =
      !gridOn && !pixelOn
        ? ''
        : `${transform.scale.toPrecision(4)}|${Math.floor(visible.x)}|${Math.floor(visible.y)}|${Math.ceil(visible.width)}|${Math.ceil(visible.height)}|${JSON.stringify(options.pixelGrid)}|${JSON.stringify(options.grid)}`;
    if (key && key !== this.key) {
      this.key = key;
      this.gridDrawn = true;
      const graphics = this.gridGraphics.clear();
      const px = 1 / transform.scale;
      const lines = (spacing: number, line: GuideLine, defaultAlpha: number) => {
        const x0 = Math.ceil(visible.x / spacing) * spacing;
        const y0 = Math.ceil(visible.y / spacing) * spacing;
        const x1 = visible.x + visible.width;
        const y1 = visible.y + visible.height;
        for (let x = x0; x <= x1; x += spacing) graphics.moveTo(x, visible.y).lineTo(x, y1);
        for (let y = y0; y <= y1; y += spacing) graphics.moveTo(visible.x, y).lineTo(x1, y);
        graphics.stroke({
          color: line.color ?? 0xffffff,
          alpha: line.alpha ?? defaultAlpha,
          width: px,
        });
      };
      if (options.grid && options.grid.spacing > 0) {
        const screenStep = options.grid.spacing * transform.scale;
        if (screenStep >= 8)
          lines(options.grid.spacing, options.grid, Math.min(0.35, (screenStep - 8) / 40 + 0.1));
      }
      if (options.pixelGrid) {
        const zoomedIn = (transform.scale - minPixelScale) / minPixelScale;
        if (transform.scale >= minPixelScale)
          lines(1, pixelGrid, Math.min(0.3, zoomedIn * 0.3 + 0.08));
      }
    }
    if (!(options.crosshair && this.pointer)) {
      if (this.crosshairDrawn) this.crosshairGraphics.clear();
      this.crosshairDrawn = false;
      return;
    }
    this.crosshairDrawn = true;
    const graphics = this.crosshairGraphics.clear();
    const line = typeof options.crosshair === 'object' ? options.crosshair : {};
    const [x, y] = this.pointer;
    graphics
      .moveTo(0, y + 0.5)
      .lineTo(size.width, y + 0.5)
      .moveTo(x + 0.5, 0)
      .lineTo(x + 0.5, size.height)
      .stroke({ color: line.color ?? 0xffffff, alpha: line.alpha ?? 0.5, width: 1 });
  }
}
