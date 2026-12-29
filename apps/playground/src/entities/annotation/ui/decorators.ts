import { isShapeType, shapeArea, shapeLength } from '@annotix/core';
import type { Annotation, MaskData } from '@annotix/core';
import { textLabel } from '@annotix/pixi';
import type { HtmlDecoratorSpec, PixiDecoratorSpec } from '@annotix/pixi';

import { css } from '#styled-system/css/index.js';

import { buttonClass, cardClass } from '@/shared/ui';

import { classColor, CLASSES, className } from '../model/classes';

/** Where decorators find mask pixels; set by the app. */
export const maskLookup: { get: (id: string) => MaskData | undefined } = { get: () => undefined };

/** Area in image px², per shape type. Your product would compute whatever "blob info" it needs. */
export function area(annotation: Annotation): number {
  const shape = annotation.shape;
  if (isShapeType(shape, 'mask')) {
    const mask = maskLookup.get(shape.maskId);
    return mask ? mask.area() : 0;
  }
  // Polygons follow the renderer's fill rule: crossing edges count once, holes subtract.
  return shapeArea(shape);
}

const formatAmount = (value: number) =>
  value >= 1e6
    ? `${(value / 1e6).toFixed(1)}M`
    : value >= 1e3
      ? `${(value / 1e3).toFixed(1)}k`
      : value.toFixed(0);

/** The UI font, for text drawn on the canvas. Load it before adding the tag (see `LABEL_FONTS`). */
const LABEL_FONT = '"Noto Sans", sans-serif';

/** The faces the info tag draws with: badge text (regular) and bare outlined text (bold). */
export const LABEL_FONTS = ['400 12px "Noto Sans"', '700 12px "Noto Sans"'] as const;

/** Every character the info tag can draw. */
export const LABEL_TEXT = `${CLASSES.map((labelClass) => labelClass.name).join('')}0123456789.kM px² · Locked`;

/** Always-on info tag drawn with GPU bitmap text: cheap enough for hundreds on screen. */
export function infoTag(look: 'badge' | 'outline', declutter = true): PixiDecoratorSpec {
  return textLabel({
    // Dense areas: show the tags that fit, selected/hovered first, then the bigger labels.
    avoidOverlap: declutter,
    anchor: 'top-left',
    offset: [0, -2],
    minScreenSize: 56,
    maxCount: 400,
    text: (annotation, state) => {
      const size = area(annotation);
      return `${className(annotation.classId)}${size ? ` · ${formatAmount(size)}px²` : ''}${state.locked ? ' · Locked' : ''}`;
    },
    // Badge: class-colored chip (inverted when selected). Outline: bare text that reads on any image.
    background:
      look === 'badge'
        ? (annotation, state) => (state.selected ? 0xffffff : classColor(annotation.classId))
        : undefined,
    color:
      look === 'badge'
        ? (annotation, state) => (state.selected ? 0x000000 : 0xffffff)
        : (annotation, state) => (state.selected ? 0xffe066 : 0xffffff),
    fontSize: look === 'outline' ? 12 : 11,
    fontFamily: LABEL_FONT,
  });
}

const cardStyle = {
  root: cardClass({
    gap: 'gap.related',
    minWidth: 'surface.overlayMin',
    padding: 'padding.overlay',
    boxShadow: 'overlay',
    fontVariantNumeric: 'tabular-nums',
  }),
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

/** What the buttons of the selection card do. */
export interface CardActions {
  onDelete(id: string): void;
  onFront(id: string): void;
  onBack(id: string): void;
  /** Present when the annotation can be replaced by its rotated bounding box. */
  onToBox?(id: string): void;
  canToBox?(annotation: Annotation): boolean;
  /** Present when the annotation (a mask) can be traced into polygons. */
  onToPolygon?(id: string): void;
  canToPolygon?(annotation: Annotation): boolean;
  /** Present when the annotation sticks out of the image. */
  onClip?(id: string): void;
  isOutside?(annotation: Annotation): boolean;
  /** Lock / unlock: locked labels are shown but can't be edited. */
  onLock?(id: string): void;
  /** Present for polygons/polylines with many vertices. */
  onSimplify?(id: string): void;
  vertexCount?(annotation: Annotation): number;
}

/** A rich DOM card for the selected annotation only: full freedom (HTML/CSS, buttons). */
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
    create(annotation, state, ctx) {
      const element = document.createElement('div');
      element.className = cardStyle.root;
      selectionCard(actions, enabled).update?.(element, annotation, state, ctx);
      return element;
    },
    update(element, annotation, state, ctx) {
      element.innerHTML = '';
      const locked = state.locked === true;
      const rows: [string, string][] = [
        ['ID', annotation.id],
        ['Class', className(annotation.classId)],
        ['Shape', annotation.shape.type],
        // Lines have no area: show their length instead.
        annotation.shape.type === 'polyline'
          ? ['Length', `${formatAmount(shapeLength(annotation.shape))} px`]
          : ['Area', `${formatAmount(area(annotation))} px²`],
        ['Size', `${ctx.bounds.width.toFixed(0)} × ${ctx.bounds.height.toFixed(0)}`],
      ];
      const vertices = actions.vertexCount?.(annotation) ?? 0;
      if (vertices) rows.push(['Vertices', vertices.toLocaleString()]);
      if (actions.isOutside?.(annotation)) rows.push(['Warning', 'Outside the image']);
      if (locked) rows.push(['Status', 'Locked (no edits)']);
      const list = document.createElement('dl');
      list.className = cardStyle.rows;
      for (const [label, value] of rows) {
        const node = document.createElement('dt');
        const dd = document.createElement('dd');
        node.className = cardStyle.key;
        dd.className = cardStyle.value;
        if (label === 'Warning' || label === 'Status') dd.dataset.warn = '';
        node.textContent = label;
        dd.textContent = value;
        list.append(node, dd);
      }
      element.appendChild(list);
      const bar = document.createElement('nav');
      bar.className = cardStyle.actions;
      const button = (label: string, title: string, fn: () => void, danger = false) => {
        const control = document.createElement('button');
        control.type = 'button';
        control.className = danger ? dangerClass : actionClass;
        control.textContent = label;
        control.title = title;
        // Keep the viewer from panning when the button is pressed.
        control.addEventListener('pointerdown', (event) => event.stopPropagation());
        control.addEventListener('click', fn);
        bar.appendChild(control);
      };
      if (actions.onLock)
        button(locked ? 'Unlock' : 'Lock', 'Lock against edits (L)', () =>
          actions.onLock?.(annotation.id),
        );
      if (!locked) {
        button('Front', 'Bring to front (Ctrl+])', () => actions.onFront(annotation.id));
        button('Back', 'Send to back (Ctrl+[)', () => actions.onBack(annotation.id));
        if (actions.onToBox && actions.canToBox?.(annotation))
          button('To box', 'Convert to the smallest rotated box (minAreaRect)', () =>
            actions.onToBox?.(annotation.id),
          );
        if (actions.onToPolygon && actions.canToPolygon?.(annotation))
          button('To polygon', 'Trace the mask outline into polygons', () =>
            actions.onToPolygon?.(annotation.id),
          );
        if (actions.onSimplify && vertices > 8)
          button('Simplify', 'Drop vertices that bend less than 1.5 px on screen', () =>
            actions.onSimplify?.(annotation.id),
          );
        if (actions.onClip && actions.isOutside?.(annotation))
          button('Clip', 'Cut at the image edge', () => actions.onClip?.(annotation.id));
        button('Delete', 'Delete (Del)', () => actions.onDelete(annotation.id), true);
      }
      element.appendChild(bar);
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
  create(annotation, state, ctx) {
    const element = document.createElement('div');
    element.className = imageLabelClass;
    imageLabel.update?.(element, annotation, state, ctx);
    return element;
  },
  update(element, annotation, _state, ctx) {
    // Font size in image px, relative to the annotation, so it scales with the image.
    const size = Math.max(ctx.bounds.width, ctx.bounds.height) / 8;
    element.style.fontSize = `${size}px`;
    element.style.translate = '-50% -50%';
    element.textContent = className(annotation.classId);
  },
};
