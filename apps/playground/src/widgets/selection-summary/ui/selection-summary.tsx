import {
  isShapeType,
  polygonDifference,
  polygonIntersection,
  polygonUnion,
  shapeArea,
  shapeToRings,
} from '@annotix/core';
import type { Annotation, MaskData } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { useAnnotixSelection } from '@annotix/react';

import { css } from '#styled-system/css/index.js';

import { classColor, CLASSES, isLocked, toggleLock, unlocked } from '@/entities/annotation';
import {
  canFitBox,
  canSimplify,
  canTracePolygon,
  fitRotatedBoxes,
  masksToPolygons,
  simplifyShapes,
} from '@/features/convert-shape';
import { hex } from '@/shared/lib';
import type { History } from '@/shared/lib';
import { Badge, Button, ButtonGrid, Hint, Kbd, Section } from '@/shared/ui';

const s = {
  bars: css({ display: 'grid', gap: 'padding.compact' }),
  bar: css({
    position: 'relative',
    overflow: 'hidden',
    display: 'flex',
    alignItems: 'center',
    gap: 'gap.related',
    minHeight: 'control.sm',
    paddingInline: 'padding.control',
    rounded: 'control',
    borderWidth: 'divider',
    borderStyle: 'solid',
    borderColor: 'border.neutral.default',
    bg: 'bg.raised.default',
    color: 'fg.neutral.default',
    textStyle: 'body.m',
    cursor: 'pointer',
    _hover: { bg: 'bg.secondary.hover', borderColor: 'border.neutral.strong' },
    _focusVisible: {
      outlineStyle: 'solid',
      outlineWidth: 'focus',
      outlineOffset: 'padding.compact',
      outlineColor: 'border.focus.default',
    },
  }),
  swatch: css({ flexShrink: 0, width: 'icon.xs', height: 'icon.xs', rounded: 'inset' }),
  fill: css({
    position: 'absolute',
    insetInlineStart: 'padding.none',
    insetBlockEnd: 'padding.none',
    height: '[2px]',
  }),
  end: css({ marginInlineStart: 'auto' }),
  subtitle: css({ margin: 'padding.none', textStyle: 'title.xs', color: 'fg.neutral.muted' }),
};

export interface SelectionSummaryProps {
  engine: Annotix | undefined;
  history: History | undefined;
  masks: Map<string, MaskData>;
}

/** Summary of a multi-selection: counts per class, relabel and delete in one go. */
export function SelectionSummary({ engine, history, masks }: SelectionSummaryProps) {
  const ids = useAnnotixSelection(engine);
  // Re-render when locks change too (the lock buttons and counts depend on them).
  useAnnotixSelection(engine, 'locked');
  if (!engine || ids.length < 2) return null;
  const countByClass = new Map<string, number>();
  for (const id of ids) {
    const classId = engine.get(id)?.classId ?? '';
    countByClass.set(classId, (countByClass.get(classId) ?? 0) + 1);
  }
  const group = (fn: () => void) => (history ? history.group(fn) : fn());
  const free = unlocked(engine, ids);
  const relabel = (classId: string) =>
    group(() => {
      for (const id of free) {
        const before = engine.get(id);
        if (!before || before.classId === classId) continue;
        const after: Annotation = { ...before, classId };
        engine.update(after);
        if (isShapeType(after.shape, 'mask'))
          engine.setMaskStyle(after.shape.maskId, { color: classColor(classId) });
        history?.push({ kind: 'change', before, after });
      }
    });
  const remove = () =>
    group(() => {
      for (const id of free) {
        const annotation = engine.get(id);
        if (!annotation) continue;
        engine.remove(id);
        history?.push({ kind: 'remove', annotation });
      }
    });
  // Area shapes (box, ellipse, polygon) can be combined; the largest one keeps its class.
  const solids = free
    .map((id) => engine.get(id))
    .filter(
      (annotation): annotation is Annotation =>
        annotation !== undefined && shapeToRings(annotation.shape) !== undefined,
    )
    .sort((a, b) => shapeArea(b.shape) - shapeArea(a.shape));
  const combine = (op: 'union' | 'subtract' | 'intersect') =>
    group(() => {
      const [base, ...rest] = solids;
      if (!base || rest.length === 0) return;
      const rings = (annotation: Annotation) => shapeToRings(annotation.shape) ?? [];
      let out: number[][][];
      if (op === 'union') out = polygonUnion(...solids.map(rings));
      else if (op === 'subtract') out = polygonDifference(rings(base), ...rest.map(rings));
      else {
        out = [rings(base)];
        for (const annotation of rest)
          out = out.flatMap((polygon) => polygonIntersection(polygon, rings(annotation)));
      }
      const stamp = Date.now().toString(36);
      const made: Annotation[] = out.map((polygon, i) => ({
        id: `${op}-${stamp}-${i}`,
        classId: base.classId,
        zIndex: base.zIndex,
        shape: { type: 'polygon', rings: polygon },
      }));
      for (const annotation of solids) {
        engine.remove(annotation.id);
        history?.push({ kind: 'remove', annotation });
      }
      engine.add(made);
      for (const annotation of made) history?.push({ kind: 'add', annotation });
      engine.setExclusiveState(
        'selected',
        made.map((annotation) => annotation.id),
      );
    });
  return (
    <Section
      title={`${ids.length.toLocaleString()} selected`}
      action={
        free.length < ids.length && (
          <Badge size="xs" tone="warning">
            {(ids.length - free.length).toLocaleString()} locked
          </Badge>
        )
      }
    >
      <div className={s.bars}>
        {CLASSES.map((labelClass) => {
          const count = countByClass.get(labelClass.id) ?? 0;
          return (
            <button
              key={labelClass.id}
              type="button"
              className={s.bar}
              title={`Change all to ${labelClass.name}`}
              onClick={() => relabel(labelClass.id)}
            >
              <span className={s.swatch} style={{ background: hex(labelClass.color) }} />
              {labelClass.name}
              <span
                className={s.fill}
                style={{
                  width: `${(count / ids.length) * 100}%`,
                  background: hex(labelClass.color),
                }}
              />
              <Kbd className={s.end}>{count}</Kbd>
            </button>
          );
        })}
      </div>
      <ButtonGrid>
        <Button variant="solid" tone="primary" onClick={() => engine.focus(ids)}>
          View all <Kbd>F</Kbd>
        </Button>
        <Button
          onClick={() =>
            group(() => {
              for (const change of engine.bringToFront(ids))
                history?.push({ kind: 'change', ...change });
            })
          }
        >
          To front <Kbd>Ctrl+]</Kbd>
        </Button>
        <Button
          onClick={() =>
            group(() => {
              for (const change of engine.sendToBack(ids))
                history?.push({ kind: 'change', ...change });
            })
          }
        >
          To back <Kbd>Ctrl+[</Kbd>
        </Button>
        <Button onClick={() => toggleLock(engine, ids)}>
          {ids.every((id) => isLocked(engine, id)) ? 'Unlock all' : 'Lock all'} <Kbd>L</Kbd>
        </Button>
        <Button tone="danger" onClick={remove} disabled={free.length === 0}>
          Delete all <Kbd>Del</Kbd>
        </Button>
      </ButtonGrid>
      {ids.some((id) => canFitBox(engine.get(id))) && (
        <Button
          variant="solid"
          tone="neutral"
          title="Turns each polygon, ellipse or mask into its smallest rotated box (minAreaRect)"
          onClick={() => fitRotatedBoxes(engine, history, ids, masks)}
        >
          All to rotated boxes ({ids.filter((id) => canFitBox(engine.get(id))).length})
        </Button>
      )}
      {ids.some((id) => canTracePolygon(engine.get(id))) && (
        <Button
          variant="solid"
          tone="neutral"
          title="Traces mask outlines into polygons (one per blob, holes kept)"
          onClick={() => masksToPolygons(engine, history, ids, masks)}
        >
          Masks to polygons ({ids.filter((id) => canTracePolygon(engine.get(id))).length})
        </Button>
      )}
      {ids.some((id) => canSimplify(engine.get(id))) && (
        <Button
          variant="solid"
          tone="neutral"
          title="Drops polygon and polyline vertices that bend less than 1.5 px on screen"
          onClick={() => simplifyShapes(engine, history, ids, 1.5 * engine.pixelSize)}
        >
          Simplify vertices ({ids.filter((id) => canSimplify(engine.get(id))).length})
        </Button>
      )}
      {solids.length >= 2 && (
        <>
          <h3 className={s.subtitle}>Combine shapes ({solids.length})</h3>
          <ButtonGrid columns={3}>
            <Button
              tone="primary"
              title="Joins them into one polygon"
              onClick={() => combine('union')}
            >
              Merge
            </Button>
            <Button
              tone="primary"
              title="Cuts the others out of the largest shape"
              onClick={() => combine('subtract')}
            >
              Subtract
            </Button>
            <Button
              tone="primary"
              title="Keeps only the area they all share"
              onClick={() => combine('intersect')}
            >
              Intersect
            </Button>
          </ButtonGrid>
        </>
      )}
      <Hint>
        Click a class to move the whole selection to it. A combined shape takes the class of the
        largest one.
      </Hint>
    </Section>
  );
}
