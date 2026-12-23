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

/** Summary of a multi-selection: counts per class, relabel and delete in one go. */
export function SelectionSummary({
  engine,
  history,
  masks,
}: {
  engine: Annotix | undefined;
  history: History | undefined;
  masks: Map<string, MaskData>;
}) {
  const ids = useAnnotixSelection(engine);
  // Re-render when locks change too (the lock buttons and counts depend on them).
  useAnnotixSelection(engine, 'locked');
  if (!engine || ids.length < 2) return null;
  const per = new Map<string, number>();
  for (const id of ids) {
    const c = engine.get(id)?.classId ?? '';
    per.set(c, (per.get(c) ?? 0) + 1);
  }
  const group = (fn: () => void) => (history ? history.group(fn) : fn());
  const free = unlocked(engine, ids);
  const relabel = (cls: string) =>
    group(() => {
      for (const id of free) {
        const before = engine.get(id);
        if (!before || before.classId === cls) continue;
        const after: Annotation = { ...before, classId: cls };
        engine.update(after);
        if (isShapeType(after.shape, 'mask'))
          engine.setMaskStyle(after.shape.maskId, { color: classColor(cls) });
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
        !!annotation && shapeToRings(annotation.shape) !== undefined,
    )
    .sort((a, b) => shapeArea(b.shape) - shapeArea(a.shape));
  const combine = (op: 'union' | 'subtract' | 'intersect') =>
    group(() => {
      const [base, ...rest] = solids;
      if (!base || !rest.length) return;
      const rings = (annotation: Annotation) => shapeToRings(annotation.shape) ?? [];
      let out: number[][][];
      if (op === 'union') out = polygonUnion(...solids.map(rings));
      else if (op === 'subtract') out = polygonDifference(rings(base), ...rest.map(rings));
      else {
        out = [rings(base)];
        for (const annotation of rest)
          out = out.flatMap((p) => polygonIntersection(p, rings(annotation)));
      }
      const stamp = Date.now().toString(36);
      const made: Annotation[] = out.map((poly, i) => ({
        id: `${op}-${stamp}-${i}`,
        classId: base.classId,
        zIndex: base.zIndex,
        shape: { type: 'polygon', rings: poly },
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
      title={`선택 ${ids.length.toLocaleString()}개`}
      action={
        free.length < ids.length && (
          <Badge tone="warning">잠김 {(ids.length - free.length).toLocaleString()}</Badge>
        )
      }
    >
      <div className={s.bars}>
        {CLASSES.map((c) => {
          const n = per.get(c.id) ?? 0;
          return (
            <button
              key={c.id}
              type="button"
              className={s.bar}
              title={`모두 ${c.name}(으)로 변경`}
              onClick={() => relabel(c.id)}
            >
              <span className={s.swatch} style={{ background: hex(c.color) }} />
              {c.name}
              <span
                className={s.fill}
                style={{ width: `${(n / ids.length) * 100}%`, background: hex(c.color) }}
              />
              <Kbd className={s.end}>{n}</Kbd>
            </button>
          );
        })}
      </div>
      <ButtonGrid>
        <Button onClick={() => engine.focus(ids)}>
          모두 보기 <Kbd>F</Kbd>
        </Button>
        <Button
          onClick={() =>
            group(() => {
              for (const c of engine.bringToFront(ids)) history?.push({ kind: 'change', ...c });
            })
          }
        >
          맨 앞으로 <Kbd>Ctrl+]</Kbd>
        </Button>
        <Button
          onClick={() =>
            group(() => {
              for (const c of engine.sendToBack(ids)) history?.push({ kind: 'change', ...c });
            })
          }
        >
          맨 뒤로 <Kbd>Ctrl+[</Kbd>
        </Button>
        <Button onClick={() => toggleLock(engine, ids)}>
          {ids.every((id) => isLocked(engine, id)) ? '모두 잠금 해제' : '모두 잠금'} <Kbd>L</Kbd>
        </Button>
        <Button tone="danger" onClick={remove} disabled={!free.length}>
          모두 삭제 <Kbd>Del</Kbd>
        </Button>
      </ButtonGrid>
      {ids.some((id) => canFitBox(engine.get(id))) && (
        <Button
          title="폴리곤·타원·마스크 등을 각각 최소 회전 박스(minAreaRect)로 바꿉니다"
          onClick={() => fitRotatedBoxes(engine, history, ids, masks)}
        >
          모두 회전 박스로 ({ids.filter((id) => canFitBox(engine.get(id))).length}개)
        </Button>
      )}
      {ids.some((id) => canTracePolygon(engine.get(id))) && (
        <Button
          title="마스크 외곽선을 따라 폴리곤으로 바꿉니다 (덩어리마다 하나, 구멍 유지)"
          onClick={() => masksToPolygons(engine, history, ids, masks)}
        >
          마스크를 폴리곤으로 ({ids.filter((id) => canTracePolygon(engine.get(id))).length}개)
        </Button>
      )}
      {ids.some((id) => canSimplify(engine.get(id))) && (
        <Button
          title="폴리곤·폴리라인에서 화면상 1.5px 이하로 굽은 꼭짓점을 없앱니다"
          onClick={() => simplifyShapes(engine, history, ids, 1.5 * engine.pixelSize)}
        >
          꼭짓점 단순화 ({ids.filter((id) => canSimplify(engine.get(id))).length}개)
        </Button>
      )}
      {solids.length >= 2 && (
        <>
          <h3 className={s.subtitle}>도형 합성 ({solids.length}개)</h3>
          <ButtonGrid columns={3}>
            <Button title="하나의 폴리곤으로 합칩니다" onClick={() => combine('union')}>
              합치기
            </Button>
            <Button
              title="가장 큰 도형에서 나머지 영역을 잘라냅니다"
              onClick={() => combine('subtract')}
            >
              빼기
            </Button>
            <Button title="모두 겹치는 영역만 남깁니다" onClick={() => combine('intersect')}>
              교집합
            </Button>
          </ButtonGrid>
        </>
      )}
      <Hint>
        클래스를 누르면 선택 전체가 그 클래스로 바뀝니다. 합성 결과는 가장 큰 도형의 클래스를
        따릅니다
      </Hint>
    </Section>
  );
}
