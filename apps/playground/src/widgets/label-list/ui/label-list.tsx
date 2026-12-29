import type { Annotation, Rect } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { useAnnotixEvent, useAnnotixSelection } from '@annotix/react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { css } from '#styled-system/css/index.js';

import { classColor, CLASSES, isPrediction, className as nameOf } from '@/entities/annotation';
import { hex, orderByKeys } from '@/shared/lib';
import { Badge, ButtonGrid, Hint, Section, Select, TextInput } from '@/shared/ui';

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
interface Row {
  id: string;
  classId?: string;
  type: string;
  width: number;
  height: number;
}

const SCOPES = [
  ['view', 'In view'],
  ['all', 'All'],
] as const;
const SORTS = [
  ['position', 'By position'],
  ['size', 'By size (outer box)'],
  ['class', 'By class'],
] as const;

/**
 * A list of labels (on screen, or all of them) with search and sort. Virtualized: only the
 * rows in the scroll window are in the DOM, so 300k labels are fine. Click selects and goes
 * there; hovering a row highlights the label through the engine's `hovered` state.
 */
export function LabelList({ engine }: { engine: Annotix }) {
  const [scope, setScope] = useState<'view' | 'all'>('view');
  const [sort, setSort] = useState<Sort>('position');
  const [search, setSearch] = useState('');
  const [top, setTop] = useState(0);
  const [tick, setTick] = useState(0);
  const selected = useAnnotixSelection(engine);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const scroller = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(MIN_HEIGHT);
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setHeight(element.clientHeight || MIN_HEIGHT));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const hoverId = useRef<string>(undefined);

  // Recompute after edits, and after the view settles when listing what's on screen.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const later = (ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setTick((tick) => tick + 1), ms);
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
    const needle = search.trim().toLowerCase();
    const out: Row[] = [];
    const keyA: number[] = [];
    const keyB: number[] = [];
    const visit = (annotation: Annotation, bounds: Rect) => {
      if (isPrediction(annotation)) return;
      if (
        needle &&
        !annotation.id.toLowerCase().includes(needle) &&
        !nameOf(annotation.classId).toLowerCase().includes(needle) &&
        !annotation.shape.type.includes(needle)
      )
        return;
      out.push({
        id: annotation.id,
        classId: annotation.classId,
        type: annotation.shape.type,
        width: bounds.width,
        height: bounds.height,
      });
      if (sort === 'position') {
        keyA.push(bounds.y);
        keyB.push(bounds.x);
      } else if (sort === 'size') {
        keyA.push(-bounds.width * bounds.height);
        keyB.push(0);
      } else {
        keyA.push(CLASSES.findIndex((labelClass) => labelClass.id === annotation.classId));
        keyB.push(-bounds.width * bounds.height);
      }
    };
    if (scope === 'view') engine.forEachIn(engine.getVisibleBounds(), visit, { visibleOnly: true });
    else
      engine.forEach(
        (annotation, bounds) => engine.isVisible(annotation.id) && visit(annotation, bounds),
      );
    // Radix sort of an index array by numeric keys: cheap even for 300k rows.
    const index = orderByKeys(keyA, keyB);
    return Array.from(index).flatMap((i) => out[i] ?? []);
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/memo-dependencies -- tick says when the engine changed
  }, [engine, scope, sort, search, tick]);

  // Keep the selected row in sight when the selection changes elsewhere (Tab, clicks).
  useEffect(() => {
    const element = scroller.current;
    const id = selected[0];
    if (!element || !id || selected.length !== 1) return;
    const i = rows.findIndex((row) => row.id === id);
    if (i < 0) return;
    if (i * ROW < element.scrollTop || (i + 1) * ROW > element.scrollTop + element.clientHeight)
      element.scrollTop = i * ROW - element.clientHeight / 2;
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
      className={s.root}
      title="Labels"
      action={<Badge>{rows.length.toLocaleString()}</Badge>}
    >
      <TextInput
        type="search"
        placeholder="Search class, ID or shape"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        aria-label="Search labels"
      />
      <ButtonGrid>
        <Select label="Scope" value={scope} onValueChange={setScope} items={SCOPES} />
        <Select label="Sort" value={sort} onValueChange={setSort} items={SORTS} />
      </ButtonGrid>
      <div
        ref={scroller}
        className={s.rows}
        onScroll={(event) => setTop(event.currentTarget.scrollTop)}
        onPointerLeave={() => setHover(undefined)}
      >
        <div style={{ height: rows.length * ROW, position: 'relative' }}>
          {rows.slice(first, last).map((row, k) => (
            <button
              key={row.id}
              type="button"
              aria-pressed={selectedSet.has(row.id)}
              className={s.row}
              style={{ top: (first + k) * ROW, height: ROW }}
              onPointerEnter={() => setHover(row.id)}
              onClick={(event) => {
                const ids =
                  event.shiftKey || event.ctrlKey || event.metaKey
                    ? [...selected, row.id]
                    : [row.id];
                engine.setExclusiveState('selected', ids);
                // Listing what's on screen: don't zoom away from it, just make sure it's visible.
                if (scope === 'view') engine.reveal(row.id);
                else engine.focus(row.id);
              }}
            >
              <span className={s.swatch} style={{ background: hex(classColor(row.classId)) }} />
              <span className={s.name}>{nameOf(row.classId)}</span>
              <span className={s.meta}>{row.type}</span>
              <span className={s.meta}>
                {Math.round(row.width)}×{Math.round(row.height)}
              </span>
            </button>
          ))}
        </div>
      </div>
      {!rows.length && <Hint>{search ? 'No matches' : 'No labels'}</Hint>}
    </Section>
  );
}
