import type { Rect } from '@annotix/core';
import { useAnnotix, useAnnotixEvent } from '@annotix/react';
import { useRef } from 'react';

import { css, cx } from '#styled-system/css/index.js';

import { Button, Kbd, Separator } from '@/shared/ui';

const s = {
  bar: css({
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
    textStyle: 'body.m',
  }),
  mono: css({ textStyle: 'code', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }),
  // Wide enough for the largest coordinates, so the rest of the bar does not shift as the pointer moves.
  pos: css({ minWidth: '[19ch]' }),
  zoom: css({ minWidth: '[7ch]', textAlign: 'end' }),
};

/** Bottom bar over the viewer: pointer position, zoom, fit / 1:1. */
const fmtZoom = (z: number) =>
  // 3 significant digits, never exponent notation: 0.45%, 3.87%, 243%.
  `${Number((z * 100).toPrecision(z * 100 >= 100 ? 4 : 3)).toLocaleString(undefined, { maximumFractionDigits: 4 })}%`;

export function StatusBar() {
  const engine = useAnnotix();
  const pos = useRef<HTMLSpanElement>(null);
  const zoomEl = useRef<HTMLSpanElement>(null);
  // Also straight to the DOM: viewchange fires every animation frame.
  useAnnotixEvent(engine, 'viewchange', (v) => {
    if (zoomEl.current) zoomEl.current.textContent = fmtZoom(v.transform.scale);
  });
  // Written straight to the DOM: no React render per pointer move.
  useAnnotixEvent(engine, 'pointermove', (e) => {
    const el = pos.current;
    if (!el) return;
    const [x, y] = e.image;
    const { width, height } = engine.viewport.imageSize;
    el.textContent =
      x >= 0 && y >= 0 && x < width && y < height
        ? `x ${Math.floor(x).toLocaleString()}  y ${Math.floor(y).toLocaleString()}`
        : '—';
  });
  const size = engine.viewport.imageSize;
  const fit = () => engine.fitBounds({ x: 0, y: 0, ...size });
  const oneToOne = () => {
    const v = engine.getVisibleBounds();
    const vs = engine.viewport.getSize();
    const midX = v.x + v.width / 2;
    const midY = v.y + v.height / 2;
    const r: Rect = {
      x: midX - vs.width / 2,
      y: midY - vs.height / 2,
      width: vs.width,
      height: vs.height,
    };
    engine.fitBounds(r);
  };
  return (
    <div className={s.bar} onPointerDown={(e) => e.stopPropagation()}>
      <span ref={pos} className={cx(s.mono, s.pos)}>
        —
      </span>
      <Separator orientation="vertical" />
      <span className={s.mono}>
        {size.width.toLocaleString()} × {size.height.toLocaleString()}
      </span>
      <Separator orientation="vertical" />
      <span ref={zoomEl} className={cx(s.mono, s.zoom)}>
        {fmtZoom(engine.getTransform().scale)}
      </span>
      <Button variant="ghost" onClick={fit}>
        맞춤 <Kbd>0</Kbd>
      </Button>
      <Button variant="ghost" onClick={oneToOne}>
        원본 크기
      </Button>
    </div>
  );
}
