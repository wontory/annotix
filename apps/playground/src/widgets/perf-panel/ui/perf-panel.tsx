import type { Annotix, AnnotixStats } from '@annotix/pixi';
import { useAnnotixEvent } from '@annotix/react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { formatBytes } from '@/shared/lib';
import { ButtonGrid, Hint, Section, StatTable, Toggle } from '@/shared/ui';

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
        <fieldset aria-label="Number of labels">
          <ButtonGrid>
            {counts.map((option) => (
              <Toggle
                key={option}
                pressed={count === option}
                onPressedChange={() => onCount(option)}
              >
                {option.toLocaleString()}
              </Toggle>
            ))}
          </ButtonGrid>
        </fieldset>
        {loadMs !== undefined && <Hint>Loaded in {loadMs.toFixed(0)} ms</Hint>}
      </Section>
      <Section title="Performance">
        <Stats engine={engine} />
      </Section>
    </>
  );
}

interface StatsProps {
  engine: Annotix | undefined;
}

/** Live numbers of the renderer, refreshed four times a second. */
function Stats({ engine }: StatsProps) {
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
  const rows: [string, ReactNode][] = [
    ['Rendered frames/s', fps],
    ['Frame time', `${stats.frameMs.toFixed(2)} ms`],
    [
      '└ Shapes / masks / overlays',
      `${stats.annotationsMs.toFixed(1)} / ${stats.masksMs.toFixed(1)} / ${stats.decoratorsMs.toFixed(1)}`,
    ],
    ['└ GPU submit', `${stats.renderMs.toFixed(2)} ms`],
    ['Scale', stats.scale < 0.01 ? stats.scale.toExponential(2) : stats.scale.toFixed(3)],
    ['Labels', stats.annotations.toLocaleString()],
    ['Chunks (visible / all)', `${stats.visibleChunks} / ${stats.chunks}`],
    ['LOD level', stats.level],
    ['Draw objects', stats.drawObjects],
    ['Pending rebuilds', stats.pendingChunks],
    ['Editing', stats.active],
    ['Mask tiles', stats.maskTiles],
    [
      'Mask memory (raw / compressed)',
      `${formatBytes(stats.maskRawBytes)} / ${formatBytes(stats.maskCompressedBytes)}`,
    ],
    ['Masks under cursor', under === '' ? '—' : under],
    ['Decorations', stats.decorations],
  ];
  return <StatTable rows={rows} />;
}
