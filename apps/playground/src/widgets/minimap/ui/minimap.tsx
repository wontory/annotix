import type { Annotation } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { AnnotixMinimap } from '@annotix/react';
import { useCallback, useMemo } from 'react';

import { css } from '#styled-system/css/index.js';

import { classColor } from '@/entities/annotation';
import { type Source, sourceThumbnail } from '@/entities/image';

const s = css({
  position: 'absolute',
  insetInlineEnd: 'padding.overlay',
  insetBlockEnd: 'padding.overlay',
  zIndex: '5',
  overflow: 'hidden',
  rounded: 'surface',
  borderWidth: 'divider',
  borderStyle: 'solid',
  borderColor: 'border.neutral.subtle',
  bg: 'bg.overlay.default',
  boxShadow: 'overlay',
  cursor: 'crosshair',
});

export interface MinimapProps {
  engine: Annotix | null;
  source: Source;
  /** Draw a dot per label (hidden classes left out). */
  labels: boolean;
  hidden: ReadonlySet<string>;
}

/** Overview in the viewer's corner, for every image source alike. */
export function Minimap({ engine, source, labels, hidden }: MinimapProps) {
  const color = useCallback(
    (a: Annotation) => (hidden.has(a.classId ?? '') ? null : classColor(a.classId)),
    [hidden],
  );
  // A new canvas would redraw the minimap: make the thumbnail once per source.
  const thumbnail = useMemo(() => sourceThumbnail(source), [source]);
  return (
    <AnnotixMinimap
      className={`minimap ${s}`}
      label="미니맵"
      engine={engine}
      thumbnail={thumbnail}
      labelColor={labels ? color : null}
      size={220}
    />
  );
}
