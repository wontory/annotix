import type { Annotix, AnnotixStats } from '@annotix/pixi';
import { useAnnotixEvent } from '@annotix/react';
import { useEffect, useRef, useState } from 'react';

import { css, cx } from '#styled-system/css/index.js';

import { mb } from '@/shared/lib';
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
  onCount: (n: number) => void;
  loadMs: number | undefined;
}

/** Load test (how many generated labels) and live renderer numbers. */
export function PerfPanel({ engine, counts, count, onCount, loadMs }: PerfPanelProps) {
  return (
    <>
      <Section title="부하 테스트">
        <fieldset className={s.grid} aria-label="레이블 개수">
          {counts.map((n) => (
            <Toggle key={n} pressed={count === n} onPressedChange={() => onCount(n)}>
              {n.toLocaleString()}개
            </Toggle>
          ))}
        </fieldset>
        {loadMs !== undefined && <Hint>불러오기 {loadMs.toFixed(0)} ms</Hint>}
      </Section>
      <Section title="성능">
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
        const p = pending.current;
        pending.current = undefined;
        if (!p) return;
        const hits = engine.hitTestMasks(p);
        const text = hits.map((h) => `${h.id} ${h.value}`).join(', ');
        setUnder((prev) => (prev === text ? prev : text));
      });
    pending.current = [event.image[0], event.image[1]];
  });
  useAnnotixEvent(engine, 'render', (st) => {
    latest.current = st;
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
    <table className={cx('stats', s.table)}>
      <tbody>
        <tr>
          <td>렌더 프레임/초</td>
          <td>{fps}</td>
        </tr>
        <tr>
          <td>프레임 처리</td>
          <td>{stats.frameMs.toFixed(2)} ms</td>
        </tr>
        <tr>
          <td>└ 도형 / 마스크 / 장식</td>
          <td>
            {stats.annotationsMs.toFixed(1)} / {stats.masksMs.toFixed(1)} /{' '}
            {stats.decoratorsMs.toFixed(1)}
          </td>
        </tr>
        <tr>
          <td>└ GPU 제출</td>
          <td>{stats.renderMs.toFixed(2)} ms</td>
        </tr>
        <tr>
          <td>배율</td>
          <td>{stats.scale < 0.01 ? stats.scale.toExponential(2) : stats.scale.toFixed(3)}</td>
        </tr>
        <tr>
          <td>레이블</td>
          <td>{stats.annotations.toLocaleString()}</td>
        </tr>
        <tr>
          <td>청크 (보이는/전체)</td>
          <td>
            {stats.visibleChunks} / {stats.chunks}
          </td>
        </tr>
        <tr>
          <td>LOD 레벨</td>
          <td>{stats.level}</td>
        </tr>
        <tr>
          <td>드로우 객체</td>
          <td>{stats.drawObjects}</td>
        </tr>
        <tr>
          <td>재구성 대기</td>
          <td>{stats.pendingChunks}</td>
        </tr>
        <tr>
          <td>편집 중</td>
          <td>{stats.active}</td>
        </tr>
        <tr>
          <td>마스크 타일</td>
          <td>{stats.maskTiles}</td>
        </tr>
        <tr>
          <td>마스크 메모리 (압축 해제/압축)</td>
          <td>
            {mb(stats.maskRawBytes)} / {mb(stats.maskCompressedBytes)}
          </td>
        </tr>
        <tr>
          <td>커서 아래 마스크</td>
          <td>{under || '-'}</td>
        </tr>
        <tr>
          <td>데코레이션</td>
          <td>{stats.decorations}</td>
        </tr>
      </tbody>
    </table>
  );
}
