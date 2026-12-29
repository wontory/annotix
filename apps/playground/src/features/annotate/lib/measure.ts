import type { Point } from '@annotix/core';
import type { Annotix, AnnotixPointerEvent } from '@annotix/pixi';
import { Graphics } from 'pixi.js';

import { css } from '#styled-system/css/index.js';

import { focusOwnsKey } from '@/shared/lib';

const s = {
  /** Distance readout next to the ruler, in screen px. */
  label: css({
    position: 'absolute',
    left: '0',
    top: '0',
    zIndex: '5',
    pointerEvents: 'none',
    paddingInline: 'padding.control',
    paddingBlock: 'padding.compact',
    rounded: 'control',
    bg: 'bg.inverse.default',
    color: 'fg.onEmphasis.default',
    textStyle: 'code',
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
    boxShadow: 'overlay',
  }),
};

const formatLength = (px: number) =>
  px >= 10_000 ? `${(px / 1000).toFixed(1)}k px` : `${px.toFixed(px < 100 ? 1 : 0)} px`;

/**
 * Ruler: drag to measure distance in image px (Shift snaps to 15°). The line is drawn in
 * screen space so it stays crisp at any zoom; the result stays until Esc or the next drag.
 */
export function setupMeasure(
  engine: Annotix,
  on: (
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    fn: (event: AnnotixPointerEvent) => void,
  ) => void,
): () => void {
  const graphics = new Graphics();
  engine.layers.screen.addChild(graphics);
  const label = document.createElement('div');
  label.className = s.label;
  label.hidden = true;
  engine.viewport.mountElement.appendChild(label);
  let start: Point | undefined;
  let end: Point | undefined;
  let dragging = false;

  const paint = () => {
    graphics.clear();
    if (!start || !end) {
      label.hidden = true;
      engine.requestRender();
      return;
    }
    const [ax, ay] = engine.imageToScreen(start);
    const [bx, by] = engine.imageToScreen(end);
    // Dark halo under a bright line reads on any image.
    graphics.moveTo(ax, ay).lineTo(bx, by).stroke({ color: 0x000000, width: 4, alpha: 0.5 });
    graphics.moveTo(ax, ay).lineTo(bx, by).stroke({ color: 0xffe066, width: 1.5 });
    const angle = Math.atan2(by - ay, bx - ax) + Math.PI / 2;
    const tickX = Math.cos(angle) * 6;
    const tickY = Math.sin(angle) * 6;
    for (const [x, y] of [
      [ax, ay],
      [bx, by],
    ] as const)
      graphics
        .moveTo(x - tickX, y - tickY)
        .lineTo(x + tickX, y + tickY)
        .stroke({ color: 0xffe066, width: 1.5 });
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const length = Math.hypot(dx, dy);
    const degrees = (Math.atan2(-dy, dx) * 180) / Math.PI; // counter-clockwise from +x, like a protractor
    label.textContent = `${formatLength(length)} · Δ${formatLength(Math.abs(dx))} × ${formatLength(Math.abs(dy))} · ${degrees.toFixed(1)}°`;
    label.hidden = false;
    label.style.transform = `translate(${Math.round(bx + 12)}px, ${Math.round(by + 12)}px)`;
    engine.requestRender();
  };
  const snap = (from: Point, to: Point, enabled: boolean): Point => {
    if (!enabled) return to;
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const step = Math.PI / 12;
    const angle = Math.round(Math.atan2(dy, dx) / step) * step;
    const length = Math.hypot(dx, dy);
    return [from[0] + Math.cos(angle) * length, from[1] + Math.sin(angle) * length];
  };
  on('pointerdown', (event) => {
    if (event.original.button !== 0) return;
    event.preventNavigation();
    start = event.image;
    end = event.image;
    dragging = true;
    paint();
  });
  on('pointermove', (event) => {
    if (!dragging || !start) return;
    event.preventNavigation();
    end = snap(start, event.image, event.original.shiftKey);
    paint();
  });
  on('pointerup', () => {
    dragging = false;
  });
  on('pointercancel', () => {
    dragging = false;
  });
  const offView = engine.on('viewchange', paint);
  const onKey = (event: KeyboardEvent) => {
    if (focusOwnsKey(event)) return;
    if (event.key !== 'Escape') return;
    start = end = undefined;
    paint();
  };
  window.addEventListener('keydown', onKey);
  return () => {
    window.removeEventListener('keydown', onKey);
    offView();
    graphics.destroy();
    label.remove();
  };
}
