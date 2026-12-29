import type { Annotation } from '@annotix/core';
import { BitmapText, Container, Graphics } from 'pixi.js';
import type { ColorSource } from 'pixi.js';

import type { DecoratorContext, DecoratorSpec, PixiDecoratorSpec } from './decorator-layer';
import type { AnnotationState } from './style';

export interface TextLabelOptions extends Omit<
  DecoratorSpec<Container>,
  'create' | 'update' | 'destroy' | 'space'
> {
  /** What to write. Return '' to show nothing for this annotation. */
  text: (annotation: Annotation, state: AnnotationState, ctx: DecoratorContext) => string;
  /** Badge color behind the text, or undefined for bare (outlined) text. Default no badge. */
  background?: (annotation: Annotation, state: AnnotationState) => ColorSource | undefined;
  /** Text color (tints the glyphs; the outline stays dark). Default white. */
  color?: (annotation: Annotation, state: AnnotationState) => ColorSource;
  /**
   * Outline width in CSS px (centered on the glyph edge, so half of it shows outside), so bare
   * text reads on any image at any zoom. Default 4 without a badge, 0 with one.
   */
  outline?: number;
  outlineColor?: ColorSource;
  fontSize?: number;
  fontFamily?: string;
  /** Default 'bold' for bare text (thin strokes vanish under the outline), 'normal' on a badge. */
  fontWeight?: 'normal' | 'bold' | '500' | '600' | '700';
  /** Badge padding [x, y], CSS px. Default [4, 2]. */
  padding?: readonly [number, number];
  /** Badge corner radius. Default 3. */
  radius?: number;
  /**
   * `'outside'` (default): top anchors sit above the shape, bottom anchors below, side anchors
   * beside it. `'inside'`: tucked inside the bounds at the anchor.
   */
  align?: 'outside' | 'inside';
}

/**
 * A ready-made text label decorator: class names, sizes, scores... Bitmap text, pooled, and
 * culled like any decorator. Use it as is or as a starting point for your own.
 *
 * ```ts
 * engine.addDecorator('label', textLabel({
 *   text: (annotation) => annotation.classId ?? '',
 *   background: (annotation) => colors[annotation.classId],
 *   minScreenSize: 40,
 * }));
 * ```
 */
export function textLabel(options: TextLabelOptions): PixiDecoratorSpec<Container> {
  const {
    text,
    background,
    color,
    outline,
    outlineColor = 0x000000,
    fontSize = 11,
    fontFamily = 'Arial',
    fontWeight,
    padding = [4, 2],
    radius = 3,
    align = 'outside',
    ...spec
  } = options;
  const badge = background !== undefined;
  const stroke = outline ?? (badge ? 0 : 4);
  const style = {
    fontFamily,
    fontSize,
    fontWeight: fontWeight ?? (badge ? 'normal' : 'bold'),
    fill: 0xffffff,
    ...(stroke > 0
      ? { stroke: { color: outlineColor, width: stroke, join: 'round' as const } }
      : {}),
  };
  const anchor = typeof spec.anchor === 'string' ? spec.anchor : spec.anchor ? 'top' : 'top-left';
  // Which corner of the label sits on the anchor point.
  const fx = anchor.endsWith('left') ? 0 : anchor.endsWith('right') ? 1 : 0.5;
  const fy = anchor.startsWith('top') ? 1 : anchor.startsWith('bottom') ? 0 : 0.5;
  const out = align === 'outside';
  const side = anchor === 'left' || anchor === 'right';
  const pivotX = side && out ? 1 - fx : fx;
  const pivotY = side || anchor === 'center' ? 0.5 : out ? fy : 1 - fy;

  const update = (
    view: Container,
    annotation: Annotation,
    state: AnnotationState,
    ctx: DecoratorContext,
  ) => {
    const [container, label] = view.children;
    if (!(container instanceof Graphics) || !(label instanceof BitmapText)) return;
    const content = text(annotation, state, ctx);
    label.text = content;
    view.visible = content !== '';
    if (!content) return;
    label.tint = color ? color(annotation, state) : 0xffffff;
    const [px, py] = badge ? padding : [0, 0];
    const width = label.width + px * 2;
    const height = label.height + py * 2;
    label.position.set(px, py);
    container.clear();
    const fill = background?.(annotation, state);
    if (fill !== undefined)
      container.roundRect(0, 0, width, height, radius).fill({ color: fill, alpha: 0.92 });
    view.pivot.set(Math.round(width * pivotX), Math.round(height * pivotY));
  };

  return {
    ...spec,
    kind: 'pixi',
    anchor: spec.anchor ?? 'top-left',
    create(annotation, state, ctx) {
      const view = new Container({ label: 'annotix:text-label' });
      view.addChild(new Graphics(), new BitmapText({ text: '', style }));
      update(view, annotation, state, ctx);
      return view;
    },
    update,
  };
}
