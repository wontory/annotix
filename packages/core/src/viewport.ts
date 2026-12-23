import type { ImageFilter } from './image-filter';
import type { Size, ViewTransform } from './types';

export interface ViewportAttachContext {
  /** Renderer-specific container that sits under all annotation layers (a PixiJS `Container` for @annotix/pixi). */
  imageLayer: unknown;
  requestRender(): void;
}

/**
 * Connects a renderer to whatever shows the image (OpenSeadragon, a plain image, your own viewer).
 * The renderer never talks to the viewer directly, only through this.
 */
export interface ViewportAdapter {
  /** The overlay canvas is appended here. It must be positioned (relative/absolute). */
  readonly mountElement: HTMLElement;
  /**
   * Pointer events are captured here, before the viewer sees them. Must contain `mountElement`.
   * Events whose target is outside `mountElement` (e.g. viewer buttons) are ignored.
   */
  readonly eventElement: HTMLElement;
  readonly imageSize: Size;
  /** Image px → mountElement CSS px, as currently displayed (mid-animation values). */
  getTransform(): ViewTransform;
  /** CSS size of mountElement. */
  getSize(): Size;
  setNavigationEnabled(enabled: boolean): void;
  /**
   * Called whenever the transform or size changes. Should fire in the same frame the viewer draws,
   * so the overlay never lags behind the image.
   */
  onChange(listener: () => void): () => void;
  /** Animate or jump so that `rect` (image px) fills the view. */
  fitBounds?(
    rect: { x: number; y: number; width: number; height: number },
    immediately?: boolean,
  ): void;
  /** Animate or jump so that image point `center` sits in the middle of the view, keeping the zoom. */
  panTo?(center: readonly [number, number], immediately?: boolean): void;
  /**
   * Zoom by `factor` keeping screen point `anchor` (mountElement CSS px) fixed. With `panBy`,
   * lets the engine drive two-finger pinch on touch screens even while a tool owns the first finger.
   */
  zoomBy?(factor: number, anchor: readonly [number, number], immediately?: boolean): void;
  /** Move the image by (dx, dy) screen CSS px. */
  panBy?(dx: number, dy: number, immediately?: boolean): void;
  /** Brightness/contrast/channels etc. for the image only (labels are unaffected). */
  setImageFilter?(filter: ImageFilter | null): void;
  /**
   * The image as currently shown, for `engine.snapshot()`: something `drawImage` accepts,
   * covering `mountElement` (any pixel density), plus a CSS `filter` to apply when copying.
   * Omit it when the image is drawn by the annotix renderer itself (it is captured anyway).
   */
  captureImage?(): { source: CanvasImageSource; filter?: string } | null;
  /** For viewports that draw the image with the same renderer. */
  attach?(ctx: ViewportAttachContext): void | Promise<void>;
  destroy(): void;
}
