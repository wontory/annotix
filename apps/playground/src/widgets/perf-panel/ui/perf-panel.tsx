import type { Annotix, AnnotixStats } from '@annotix/pixi';
import { useAnnotixEvent } from '@annotix/react';
import { useEffect, useRef, useState } from 'react';

import { css } from '#styled-system/css/index.js';

import { formatBytes } from '@/shared/lib';
import { Hint, Section, Toggle } from '@/shared/ui';

const s = {
  grid: css({
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gap: 'padding.compact',
  }),
  table: css({
    width: 'fill',
    borderCollapse: 'collapse',
    textStyle: 'body.m',
    fontVariantNumeric: 'tabular-nums',
    '& td': {
      paddingBlock: 'padding.compact',
      borderBlockEndWidth: 'divider',
      borderBlockEndStyle: 'solid',
      borderBlockEndColor: 'border.neutral.muted',
      color: 'fg.neutral.muted',
    },
    // Values never wrap; long names wrap instead.
    '& td:last-child': {
      textAlign: 'end',
      textStyle: 'code',
      color: 'fg.neutral.default',
      whiteSpace: 'nowrap',
      paddingInlineStart: 'gap.related',
    },
  }),
};

export interface PerfPanelProps {
  engine: Annotix | undefined;
  counts: number[];
  count: number;
  onCount: (count: number) => void;
  loadMs: number | undefined;
}

/** Load test (how many generated labels) and live renderer numbers. */
export function PerfPanel({ engine, counts, count, onCount, loadMs }: PerfPanelProps) {
  return (
    <>
      <Section title="Load test">
        <fieldset className={s.grid} aria-label="Number of labels">
          {counts.map((option) => (
            <Toggle key={option} pressed={count === option} onPressedChange={() => onCount(option)}>
              {option.toLocaleString()}
            </Toggle>
          ))}
        </fieldset>
        {loadMs !== undefined && <Hint>Loaded in {loadMs.toFixed(0)} ms</Hint>}
      </Section>
      <Section title="Performance">
        <Stats engine={engine} />
      </Section>
    </>
  );
}

function Stats({ engine }: { engine: Annotix | undefined }) {
  const [stats, setStats] = useState<AnnotixStats>();
  const [fps, setFps] = useState(0);
  const frames = useRef<number[]>([]);
  const latest = useRef<AnnotixStats>(undefined);
  const [under, setUnder] = useState('');
  // At most one mask lookup per frame, and a React update only when the text changes.
  const pending = useRef<[number, number]>(undefined);
  useAnnotixEvent(engine, 'pointermove', (event) => {
    if (!engine) return;
    if (!pending.current)
      requestAnimationFrame(() => {
        const batch = pending.current;
        pending.current = undefined;
        if (!batch) return;
        const hits = engine.hitTestMasks(batch);
        const text = hits.map((hit) => `${hit.id} ${hit.value}`).join(', ');
        setUnder((previous) => (previous === text ? previous : text));
      });
    pending.current = [event.image[0], event.image[1]];
  });
  useAnnotixEvent(engine, 'render', (next) => {
    latest.current = next;
    const now = performance.now();
    frames.current.push(now);
    while ((frames.current[0] ?? now) < now - 1000) frames.current.shift();
  });
  useEffect(() => {
    const id = setInterval(() => {
      setStats(latest.current && { ...latest.current });
      setFps(frames.current.length);
    }, 250);
    return () => clearInterval(id);
  }, []);
  if (!stats) return null;
  return (
    <table className={s.table}>
      <tbody>
        <tr>
          <td>Rendered frames/s</td>
          <td>{fps}</td>
        </tr>
        <tr>
          <td>Frame time</td>
          <td>{stats.frameMs.toFixed(2)} ms</td>
        </tr>
        <tr>
          <td>└ Shapes / masks / overlays</td>
          <td>
            {stats.annotationsMs.toFixed(1)} / {stats.masksMs.toFixed(1)} /{' '}
            {stats.decoratorsMs.toFixed(1)}
          </td>
        </tr>
        <tr>
          <td>└ GPU submit</td>
          <td>{stats.renderMs.toFixed(2)} ms</td>
        </tr>
        <tr>
          <td>Scale</td>
          <td>{stats.scale < 0.01 ? stats.scale.toExponential(2) : stats.scale.toFixed(3)}</td>
        </tr>
        <tr>
          <td>Labels</td>
          <td>{stats.annotations.toLocaleString()}</td>
        </tr>
        <tr>
          <td>Chunks (visible / all)</td>
          <td>
            {stats.visibleChunks} / {stats.chunks}
          </td>
        </tr>
        <tr>
          <td>LOD level</td>
          <td>{stats.level}</td>
        </tr>
        <tr>
          <td>Draw objects</td>
          <td>{stats.drawObjects}</td>
        </tr>
        <tr>
          <td>Pending rebuilds</td>
          <td>{stats.pendingChunks}</td>
        </tr>
        <tr>
          <td>Editing</td>
          <td>{stats.active}</td>
        </tr>
        <tr>
          <td>Mask tiles</td>
          <td>{stats.maskTiles}</td>
        </tr>
        <tr>
          <td>Mask memory (raw / compressed)</td>
          <td>
            {formatBytes(stats.maskRawBytes)} / {formatBytes(stats.maskCompressedBytes)}
          </td>
        </tr>
        <tr>
          <td>Masks under cursor</td>
          <td>{under || '-'}</td>
        </tr>
        <tr>
          <td>Decorations</td>
          <td>{stats.decorations}</td>
        </tr>
      </tbody>
    </table>
  );
}
