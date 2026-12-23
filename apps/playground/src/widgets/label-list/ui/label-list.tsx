import type { Annotation, Rect } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { useAnnotixEvent, useAnnotixSelection } from '@annotix/react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { css, cx } from '#styled-system/css/index.js';

import { classColor, CLASSES, isPrediction, className as nameOf } from '@/entities/annotation';
import { hex, orderByKeys } from '@/shared/lib';
import { Badge, ButtonGrid, Hint, NativeSelect, Section, TextInput } from '@/shared/ui';

const ROW = 26;
// Height until the first measurement; afterwards the list fills what the panel leaves it.
const MIN_HEIGHT = 240;

const s = {
  root: css({ flex: '1', minHeight: '[360px]' }),
  rows: css({
    flex: '1',
    minHeight: '[240px]',
    overflowY: 'auto',
    contain: 'strict',
    rounded: 'control',
    borderWidth: 'divider',
    borderStyle: 'solid',
    borderColor: 'border.neutral.default',
    bg: 'bg.sunken.default',
  }),
  row: css({
    position: 'absolute',
    insetInline: 'padding.none',
    display: 'flex',
    alignItems: 'center',
    gap: 'gap.inline',
    paddingInline: 'padding.control',
    border: 'none',
    bg: 'bg.transparent.default',
    color: 'fg.neutral.default',
    textStyle: 'body.s',
    textAlign: 'start',
    fontVariantNumeric: 'tabular-nums',
    cursor: 'pointer',
    _hover: { bg: 'bg.secondary.hover' },
    _pressed: { bg: 'bg.primary.subtle', color: 'fg.primary.default' },
    _focusVisible: {
      outlineStyle: 'solid',
      outlineWidth: 'focus',
      outlineOffset: '-padding.compact',
      outlineColor: 'border.focus.default',
    },
  }),
  swatch: css({ flexShrink: 0, width: 'icon.xs', height: 'icon.xs', rounded: 'inset' }),
  name: css({
    flex: '1',
    minWidth: '0',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  }),
  meta: css({ color: 'fg.neutral.subtle' }),
};

type Sort = 'position' | 'size' | 'class';
const SORTS: Sort[] = ['position', 'size', 'class'];
interface Row {
  id: string;
  classId?: string;
  type: string;
  w: number;
  h: number;
}

/**
 * A list of labels (on screen, or all of them) with search and sort. Virtualized: only the
 * rows in the scroll window are in the DOM, so 300k labels are fine. Click selects and goes
 * there; hovering a row highlights the label through the engine's `hovered` state.
 */
export function LabelList({ engine }: { engine: Annotix }) {
  const [scope, setScope] = useState<'view' | 'all'>('view');
  const [sort, setSort] = useState<Sort>('position');
  const [q, setQ] = useState('');
  const [top, setTop] = useState(0);
  const [tick, setTick] = useState(0);
  const selected = useAnnotixSelection(engine);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const scroller = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(MIN_HEIGHT);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight || MIN_HEIGHT));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const hoverId = useRef<string>(undefined);

  // Recompute after edits, and after the view settles when listing what's on screen.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const later = (ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setTick((t) => t + 1), ms);
  };
  useAnnotixEvent(engine, 'change', () => later(250));
  useAnnotixEvent(engine, 'viewchange', () => {
    if (scope === 'view') later(200);
  });
  // The first load can land before this list subscribes: look once more after mounting.
  useEffect(() => {
    later(0);
    return () => clearTimeout(timer.current);
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies -- on mount only
  }, []);

  // Derived from the engine, recomputed when `tick` moves.
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const out: Row[] = [];
    const keyA: number[] = [];
    const keyB: number[] = [];
    const visit = (a: Annotation, b: Rect) => {
      if (isPrediction(a)) return;
      if (
        needle &&
        !a.id.toLowerCase().includes(needle) &&
        !nameOf(a.classId).toLowerCase().includes(needle) &&
        !a.shape.type.includes(needle)
      )
        return;
      out.push({ id: a.id, classId: a.classId, type: a.shape.type, w: b.width, h: b.height });
      if (sort === 'position') {
        keyA.push(b.y);
        keyB.push(b.x);
      } else if (sort === 'size') {
        keyA.push(-b.width * b.height);
        keyB.push(0);
      } else {
        keyA.push(CLASSES.findIndex((c) => c.id === a.classId));
        keyB.push(-b.width * b.height);
      }
    };
    if (scope === 'view') engine.forEachIn(engine.getVisibleBounds(), visit, { visibleOnly: true });
    else engine.forEach((a, b) => engine.isVisible(a.id) && visit(a, b));
    // Radix sort of an index array by numeric keys: cheap even for 300k rows.
    const idx = orderByKeys(keyA, keyB);
    return Array.from(idx).flatMap((i) => out[i] ?? []);
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/memo-dependencies -- tick says when the engine changed
  }, [engine, scope, sort, q, tick]);

  // Keep the selected row in sight when the selection changes elsewhere (Tab, clicks).
  useEffect(() => {
    const el = scroller.current;
    const id = selected[0];
    if (!el || !id || selected.length !== 1) return;
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0) return;
    if (i * ROW < el.scrollTop || (i + 1) * ROW > el.scrollTop + el.clientHeight)
      el.scrollTop = i * ROW - el.clientHeight / 2;
  }, [selected, rows]);

  const setHover = (id: string | undefined) => {
    if (hoverId.current === id) return;
    if (hoverId.current) engine.setState(hoverId.current, { hovered: false });
    hoverId.current = id;
    if (id) engine.setState(id, { hovered: true });
  };
  // Clear the highlight on unmount only.
  // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  useEffect(() => () => setHover(undefined), []);

  const first = Math.max(0, Math.floor(top / ROW) - 4);
  const last = Math.min(rows.length, Math.ceil((top + height) / ROW) + 4);
  return (
    <Section
      className={cx('label-list', s.root)}
      title="레이블 목록"
      action={<Badge className="count">{rows.length.toLocaleString()}개</Badge>}
    >
      <TextInput
        type="search"
        placeholder="클래스·ID·도형 검색"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label="레이블 검색"
      />
      <ButtonGrid>
        <NativeSelect
          value={scope}
          onChange={(e) => setScope(e.target.value === 'all' ? 'all' : 'view')}
          aria-label="범위"
        >
          <option value="view">화면 안</option>
          <option value="all">전체</option>
        </NativeSelect>
        <NativeSelect
          value={sort}
          onChange={(e) => setSort(SORTS.find((s) => s === e.target.value) ?? 'position')}
          aria-label="정렬"
        >
          <option value="position">위치순</option>
          <option value="size">크기순 (외곽 박스)</option>
          <option value="class">클래스순</option>
        </NativeSelect>
      </ButtonGrid>
      <div
        ref={scroller}
        className={cx('rows', s.rows)}
        onScroll={(e) => setTop(e.currentTarget.scrollTop)}
        onPointerLeave={() => setHover(undefined)}
      >
        <div style={{ height: rows.length * ROW, position: 'relative' }}>
          {rows.slice(first, last).map((r, k) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={selectedSet.has(r.id)}
              className={s.row}
              style={{ top: (first + k) * ROW, height: ROW }}
              onPointerEnter={() => setHover(r.id)}
              onClick={(e) => {
                const ids = e.shiftKey || e.ctrlKey || e.metaKey ? [...selected, r.id] : [r.id];
                engine.setExclusiveState('selected', ids);
                // Listing what's on screen: don't zoom away from it, just make sure it's visible.
                if (scope === 'view') engine.reveal(r.id);
                else engine.focus(r.id);
              }}
            >
              <span className={s.swatch} style={{ background: hex(classColor(r.classId)) }} />
              <span className={s.name}>{nameOf(r.classId)}</span>
              <span className={s.meta}>{r.type}</span>
              <span className={s.meta}>
                {Math.round(r.w)}×{Math.round(r.h)}
              </span>
            </button>
          ))}
        </div>
      </div>
      {!rows.length && <Hint>{q ? '검색 결과 없음' : '레이블 없음'}</Hint>}
    </Section>
  );
}
