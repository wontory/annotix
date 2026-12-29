import type { Rect } from '@annotix/core';
import { useAnnotix, useAnnotixEvent } from '@annotix/react';
import { useRef } from 'react';

import { css, cx } from '#styled-system/css/index.js';

import { Button, Kbd, Separator } from '@/shared/ui';

const s = {
  status: css({
    position: 'absolute',
    insetInlineStart: 'padding.overlay',
    insetBlockEnd: 'padding.overlay',
    zIndex: '5',
    display: 'flex',
    alignItems: 'center',
    gap: 'gap.related',
    paddingInlineStart: 'padding.overlay',
    paddingInlineEnd: 'padding.compact',
    paddingBlock: 'padding.compact',
    rounded: 'surface',
    borderWidth: 'divider',
    borderStyle: 'solid',
    borderColor: 'border.neutral.subtle',
    bg: 'bg.overlay.default',
    boxShadow: 'overlay',
    color: 'fg.neutral.muted',
    textStyle: 'body.s',
  }),
  mono: css({ textStyle: 'code', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }),
  // Wide enough for the largest coordinates, so the rest of the bar does not shift as the pointer moves.
  position: css({ minWidth: '[19ch]' }),
  zoom: css({ minWidth: '[7ch]', textAlign: 'end' }),
};

const formatZoom = (zoom: number) =>
  // 3 significant digits, never exponent notation: 0.45%, 3.87%, 243%.
  `${Number((zoom * 100).toPrecision(zoom * 100 >= 100 ? 4 : 3)).toLocaleString(undefined, { maximumFractionDigits: 4 })}%`;

/** Bottom bar over the viewer: pointer position, zoom, fit / 1:1. */
export function StatusBar() {
  const engine = useAnnotix();
  const position = useRef<HTMLSpanElement>(null);
  const zoomEl = useRef<HTMLSpanElement>(null);
  // Also straight to the DOM: viewchange fires every animation frame.
  useAnnotixEvent(engine, 'viewchange', (view) => {
    if (zoomEl.current) zoomEl.current.textContent = formatZoom(view.transform.scale);
  });
  // Written straight to the DOM: no React render per pointer move.
  useAnnotixEvent(engine, 'pointermove', (event) => {
    const element = position.current;
    if (!element) return;
    const [x, y] = event.image;
    const { width, height } = engine.viewport.imageSize;
    element.textContent =
      x >= 0 && y >= 0 && x < width && y < height
        ? `x ${Math.floor(x).toLocaleString()}  y ${Math.floor(y).toLocaleString()}`
        : '—';
  });
  const size = engine.viewport.imageSize;
  const fit = () => engine.fitBounds({ x: 0, y: 0, ...size });
  const oneToOne = () => {
    const bounds = engine.getVisibleBounds();
    const viewportSize = engine.viewport.getSize();
    const midX = bounds.x + bounds.width / 2;
    const midY = bounds.y + bounds.height / 2;
    const rect: Rect = {
      x: midX - viewportSize.width / 2,
      y: midY - viewportSize.height / 2,
      width: viewportSize.width,
      height: viewportSize.height,
    };
    engine.fitBounds(rect);
  };
  return (
    <footer className={s.status} onPointerDown={(event) => event.stopPropagation()}>
      <span ref={position} className={cx(s.mono, s.position)}>
        —
      </span>
      <Separator orientation="vertical" />
      <span className={s.mono}>
        {size.width.toLocaleString()} × {size.height.toLocaleString()}
      </span>
      <Separator orientation="vertical" />
      <span ref={zoomEl} className={cx(s.mono, s.zoom)}>
        {formatZoom(engine.getTransform().scale)}
      </span>
      <Button variant="ghost" onClick={fit}>
        Fit <Kbd>0</Kbd>
      </Button>
      <Button variant="ghost" onClick={oneToOne}>
        Actual size
      </Button>
    </footer>
  );
}
