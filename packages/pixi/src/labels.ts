import type { Annotation } from '@annotix/core';
import { BitmapText, type ColorSource, Container, Graphics } from 'pixi.js';
import type { DecoratorContext, DecoratorSpec, PixiDecoratorSpec } from './decorator-layer';
import type { AnnotationState } from './style';

export interface TextLabelOptions extends Omit<
  DecoratorSpec<Container>,
  'create' | 'update' | 'destroy' | 'space'
> {
  /** What to write. Return '' to show nothing for this annotation. */
  text: (a: Annotation, state: AnnotationState, ctx: DecoratorContext) => string;
  /** Badge colour behind the text, or null for bare (outlined) text. Default: no badge. */
  background?: (a: Annotation, state: AnnotationState) => ColorSource | null;
  /** Text colour (tints the glyphs; the outline stays dark). Default white. */
  color?: (a: Annotation, state: AnnotationState) => ColorSource;
  /**
   * Outline width in CSS px (centred on the glyph edge, so half of it shows outside), so bare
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
 *   text: (a) => a.classId ?? '',
 *   background: (a) => colors[a.classId],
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
  const badge = !!background;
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
    a: Annotation,
    state: AnnotationState,
    ctx: DecoratorContext,
  ) => {
    const [bg, label] = view.children as [Graphics, BitmapText];
    const s = text(a, state, ctx);
    label.text = s;
    view.visible = s !== '';
    if (!s) return;
    label.tint = color ? color(a, state) : 0xffffff;
    const [px, py] = badge ? padding : [0, 0];
    const w = label.width + px * 2;
    const h = label.height + py * 2;
    label.position.set(px, py);
    bg.clear();
    const fill = background?.(a, state);
    if (fill !== null && fill !== undefined)
      bg.roundRect(0, 0, w, h, radius).fill({ color: fill, alpha: 0.92 });
    view.pivot.set(Math.round(w * pivotX), Math.round(h * pivotY));
  };

  return {
    ...spec,
    kind: 'pixi',
    anchor: spec.anchor ?? 'top-left',
    create(a, state, ctx) {
      const view = new Container({ label: 'annotix:text-label' });
      view.addChild(new Graphics(), new BitmapText({ text: '', style }));
      update(view, a, state, ctx);
      return view;
    },
    update,
  };
}
