import { isShapeType, shapeArea, shapeLength } from '@annotix/core';
import type { Annotation, MaskData } from '@annotix/core';
import { textLabel } from '@annotix/pixi';
import type { HtmlDecoratorSpec, PixiDecoratorSpec } from '@annotix/pixi';

import { css, cx } from '#styled-system/css/index.js';

import { buttonClass, cardClass } from '@/shared/ui';

import { classColor, CLASSES, className } from '../model/classes';

/** Where decorators find mask pixels; set by the app. */
export const maskLookup: { get: (id: string) => MaskData | undefined } = { get: () => undefined };

/** Area in image px², per shape type. Your product would compute whatever "blob info" it needs. */
export function area(a: Annotation): number {
  const s = a.shape;
  if (isShapeType(s, 'mask')) {
    const m = maskLookup.get(s.maskId);
    return m ? m.area() : 0;
  }
  // Polygons follow the renderer's fill rule: crossing edges count once, holes subtract.
  return shapeArea(s);
}

const fmt = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : n.toFixed(0);

/** The UI font, for text drawn on the canvas. Load it before adding the tag (see `LABEL_FONTS`). */
const LABEL_FONT = '"Noto Sans KR", sans-serif';

/** The faces the info tag draws with: badge text (regular) and bare outlined text (bold). */
export const LABEL_FONTS = ['400 12px "Noto Sans KR"', '700 12px "Noto Sans KR"'] as const;

/** Every character the info tag can draw. */
export const LABEL_TEXT = `${CLASSES.map((c) => c.name).join('')}0123456789.kM px² · 잠김`;

/** Always-on info tag drawn with GPU bitmap text: cheap enough for hundreds on screen. */
export function infoTag(look: 'badge' | 'outline', declutter = true): PixiDecoratorSpec {
  return textLabel({
    // Dense areas: show the tags that fit, selected/hovered first, then the bigger labels.
    avoidOverlap: declutter,
    anchor: 'top-left',
    offset: [0, -2],
    minScreenSize: 56,
    maxCount: 400,
    text: (a, s) => {
      const ar = area(a);
      return `${className(a.classId)}${ar ? ` · ${fmt(ar)}px²` : ''}${s.locked ? ' · 잠김' : ''}`;
    },
    // Badge: class-colored chip (inverted when selected). Outline: bare text that reads on any image.
    background:
      look === 'badge' ? (a, s) => (s.selected ? 0xffffff : classColor(a.classId)) : undefined,
    color:
      look === 'badge'
        ? (_a, s) => (s.selected ? 0x000000 : 0xffffff)
        : (_a, s) => (s.selected ? 0xffe066 : 0xffffff),
    fontSize: look === 'outline' ? 12 : 11,
    fontFamily: LABEL_FONT,
  });
}

const cardStyle = {
  root: cx(
    'card',
    cardClass({
      gap: 'gap.related',
      minWidth: 'surface.overlayMin',
      padding: 'padding.overlay',
      boxShadow: 'overlay',
      fontVariantNumeric: 'tabular-nums',
    }),
  ),
  rows: css({
    display: 'grid',
    gridTemplateColumns: 'auto minmax(0, 1fr)',
    columnGap: 'gap.distinct',
    rowGap: 'padding.compact',
    textStyle: 'body.s',
    margin: 'padding.none',
  }),
  key: css({ color: 'fg.neutral.muted' }),
  value: css({
    textAlign: 'end',
    fontWeight: 'medium',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    margin: 'padding.none',
    '&[data-warn]': { color: 'fg.warning.default' },
  }),
  actions: css({
    display: 'flex',
    flexWrap: 'wrap',
    gap: 'padding.compact',
    pointerEvents: 'auto',
  }),
};
const actionClass = buttonClass('outline', 'neutral', 'xs');
const dangerClass = buttonClass('outline', 'danger', 'xs');

/** A rich DOM card for the selected annotation only: full freedom (HTML/CSS, buttons). */
export interface CardActions {
  onDelete(id: string): void;
  onFront(id: string): void;
  onBack(id: string): void;
  /** Present when the annotation can be replaced by its rotated bounding box. */
  onToBox?(id: string): void;
  canToBox?(a: Annotation): boolean;
  /** Present when the annotation (a mask) can be traced into polygons. */
  onToPolygon?(id: string): void;
  canToPolygon?(a: Annotation): boolean;
  /** Present when the annotation sticks out of the image. */
  onClip?(id: string): void;
  isOutside?(a: Annotation): boolean;
  /** Lock / unlock: locked labels are shown but can't be edited. */
  onLock?(id: string): void;
  /** Present for polygons/polylines with many vertices. */
  onSimplify?(id: string): void;
  vertexCount?(a: Annotation): number;
}

export function selectionCard(
  actions: CardActions,
  enabled: () => boolean = () => true,
): HtmlDecoratorSpec<HTMLDivElement> {
  return {
    filter: () => enabled(),
    kind: 'html',
    anchor: 'top-right',
    // Clear of the editor's resize handles on the right edge.
    offset: [16, 0],
    // Slides along the screen edge instead of being cut off.
    keepInView: 8,
    maxCount: 5,
    withState: 'selected',
    create(a, state, ctx) {
      const el = document.createElement('div');
      el.className = cardStyle.root;
      selectionCard(actions, enabled).update?.(el, a, state, ctx);
      return el;
    },
    update(el, a, state, ctx) {
      el.innerHTML = '';
      const locked = !!state.locked;
      const rows: [string, string][] = [
        ['ID', a.id],
        ['클래스', className(a.classId)],
        ['도형', a.shape.type],
        // Lines have no area: show their length instead.
        a.shape.type === 'polyline'
          ? ['길이', `${fmt(shapeLength(a.shape))} px`]
          : ['면적', `${fmt(area(a))} px²`],
        ['크기', `${ctx.bounds.width.toFixed(0)} × ${ctx.bounds.height.toFixed(0)}`],
      ];
      const nv = actions.vertexCount?.(a) ?? 0;
      if (nv) rows.push(['꼭짓점', nv.toLocaleString()]);
      if (actions.isOutside?.(a)) rows.push(['경고', '이미지 밖으로 나감']);
      if (locked) rows.push(['상태', '잠김 (편집 불가)']);
      const list = document.createElement('dl');
      list.className = cardStyle.rows;
      for (const [k, v] of rows) {
        const dt = document.createElement('dt');
        const dd = document.createElement('dd');
        dt.className = cardStyle.key;
        dd.className = cardStyle.value;
        if (k === '경고' || k === '상태') dd.dataset.warn = '';
        dt.textContent = k;
        dd.textContent = v;
        list.append(dt, dd);
      }
      el.appendChild(list);
      const bar = document.createElement('nav');
      bar.className = cardStyle.actions;
      const button = (label: string, title: string, fn: () => void, danger = false) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = danger ? dangerClass : actionClass;
        btn.textContent = label;
        btn.title = title;
        // Keep the viewer from panning when the button is pressed.
        btn.addEventListener('pointerdown', (e) => e.stopPropagation());
        btn.addEventListener('click', fn);
        bar.appendChild(btn);
      };
      if (actions.onLock)
        button(locked ? '잠금 해제' : '잠금', '편집 잠금 (L)', () => actions.onLock?.(a.id));
      if (!locked) {
        button('맨 앞', '맨 앞으로 (Ctrl+])', () => actions.onFront(a.id));
        button('맨 뒤', '맨 뒤로 (Ctrl+[)', () => actions.onBack(a.id));
        if (actions.onToBox && actions.canToBox?.(a))
          button('박스로', '최소 회전 박스로 바꾸기 (minAreaRect)', () => actions.onToBox?.(a.id));
        if (actions.onToPolygon && actions.canToPolygon?.(a))
          button('폴리곤으로', '마스크 외곽선을 폴리곤으로 바꾸기', () =>
            actions.onToPolygon?.(a.id),
          );
        if (actions.onSimplify && nv > 8)
          button('단순화', '화면에서 1.5px 이하로 굽은 꼭짓점 없애기', () =>
            actions.onSimplify?.(a.id),
          );
        if (actions.onClip && actions.isOutside?.(a))
          button('자르기', '이미지 경계에서 잘라내기', () => actions.onClip?.(a.id));
        button('삭제', '삭제 (Delete)', () => actions.onDelete(a.id), true);
      }
      el.appendChild(bar);
    },
    updateOnZoom: false,
  };
}

const imageLabelClass = css({
  color: '[white]',
  fontWeight: 'bold',
  whiteSpace: 'nowrap',
  textShadow: '[0 0 0.15em rgb(0 0 0 / 0.8)]',
  opacity: 0.85,
});

/** A label authored in image px: it grows with zoom like ink on the slide. */
export const imageLabel: HtmlDecoratorSpec<HTMLDivElement> = {
  kind: 'html',
  space: 'image',
  anchor: 'center',
  minScreenSize: 120,
  maxCount: 60,
  create(a, state, ctx) {
    const el = document.createElement('div');
    el.className = imageLabelClass;
    imageLabel.update?.(el, a, state, ctx);
    return el;
  },
  update(el, a, _state, ctx) {
    // Font size in image px, relative to the annotation, so it scales with the image.
    const size = Math.max(ctx.bounds.width, ctx.bounds.height) / 8;
    el.style.fontSize = `${size}px`;
    el.style.translate = '-50% -50%';
    el.textContent = className(a.classId);
  },
};
