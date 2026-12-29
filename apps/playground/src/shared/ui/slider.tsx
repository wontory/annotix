import { normalizeProps, useMachine } from '@zag-js/react';
import * as slider from '@zag-js/slider';
import { useId } from 'react';

import { css, cx, sva } from '#styled-system/css/index.js';

import type { ControlSize } from './button';

const sliderRecipe = sva({
  slots: [
    'root',
    'label',
    'thumb',
    'valueText',
    'track',
    'range',
    'control',
    'markerGroup',
    'marker',
    'draggingIndicator',
    'hiddenInput',
  ],
  base: {
    hiddenInput: {},
    root: {
      display: 'grid',
      gridTemplateColumns: '1fr auto',
      alignItems: 'baseline',
      columnGap: 'gap.related',
      rowGap: 'padding.compact',
      color: 'fg.neutral.default',
      '&[data-orientation=vertical]': {
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'center',
      },
    },
    label: {
      textStyle: 'label.s',
      color: 'fg.neutral.muted',
      _disabled: { color: 'fg.neutral.disabled' },
    },
    thumb: {
      display: 'grid',
      placeItems: 'center',
      width: 'target.minimum',
      height: 'target.minimum',
      rounded: 'pill',
      cursor: 'grab',
      outline: 'none',
      _disabled: { cursor: 'not-allowed' },
      '&[data-dragging]': { cursor: 'grabbing' },
      '&::after': {
        content: '""',
        rounded: 'pill',
        bg: 'bg.raised.default',
        borderWidth: 'emphasis',
        borderStyle: 'solid',
        borderColor: 'border.neutral.strong',
        transitionProperty: 'colors',
        transitionDuration: 'interaction',
        transitionTimingFunction: 'interaction',
      },
      '&:not([data-disabled], [data-invalid], [data-dragging]):hover::after': {
        bg: 'bg.secondary.default',
      },
      '&[data-dragging]:not([data-invalid])::after': {
        bg: 'bg.primary.default',
        borderColor: 'bg.primary.default',
      },
      '&:not([data-input-modality=pointer] *):focus-visible::after': {
        outlineStyle: 'solid',
        outlineWidth: 'focus',
        outlineOffset: 'padding.compact',
        outlineColor: 'border.focus.default',
      },
      '&[data-invalid]::after': { borderColor: 'bg.error.default' },
      '&[data-disabled]::after': {
        bg: 'bg.raised.default',
        borderColor: 'border.neutral.default',
        _highContrast: { borderColor: 'system.grayText' },
      },
    },
    valueText: {
      textStyle: 'body.m',
      color: 'fg.neutral.muted',
      fontVariantNumeric: 'tabular-nums',
      justifySelf: 'end',
      _disabled: { color: 'fg.neutral.disabled' },
    },
    track: {
      position: 'relative',
      flex: '1',
      rounded: 'pill',
      bg: 'bg.secondary.default',
      borderStyle: 'solid',
      borderWidth: 'none',
      borderColor: 'bg.secondary.default',
      '&[data-orientation=horizontal]': { borderBlockStartWidth: 'emphasis' },
      '&[data-orientation=vertical]': { height: 'fill', borderInlineStartWidth: 'emphasis' },
      _disabled: { bg: 'bg.neutral.muted', borderColor: 'bg.neutral.muted' },
    },
    range: {
      rounded: 'pill',
      bg: 'bg.primary.default',
      borderStyle: 'solid',
      borderWidth: 'none',
      borderColor: 'bg.primary.default',
      '&[data-orientation=horizontal]': {
        insetBlockEnd: 'padding.none',
        height: 'fill',
        borderBlockStartWidth: 'emphasis',
      },
      '&[data-orientation=vertical]': {
        insetInlineEnd: 'padding.none',
        width: 'fill',
        borderInlineStartWidth: 'emphasis',
      },
      _highContrast: { bg: 'system.highlight', borderColor: 'system.highlight' },
      '&[data-invalid]': { bg: 'bg.error.default', borderColor: 'bg.error.default' },
      _disabled: {
        bg: 'border.neutral.default',
        borderColor: 'border.neutral.default',
        _highContrast: { bg: 'system.grayText', borderColor: 'system.grayText' },
      },
    },
    control: {
      gridColumn: '1 / -1',
      display: 'flex',
      alignItems: 'center',
      minHeight: 'target.minimum',
      '&[data-orientation=vertical]': {
        flexDirection: 'column',
        justifyContent: 'center',
        minWidth: 'target.minimum',
        height: 'fill',
      },
    },
    markerGroup: {
      gridColumn: '1 / -1',
      color: 'fg.neutral.muted',
    },
    marker: {
      textStyle: 'detail',
      color: 'fg.neutral.muted',
      fontVariantNumeric: 'tabular-nums',
      _disabled: { color: 'fg.neutral.disabled' },
    },
    draggingIndicator: {
      paddingInline: 'padding.control',
      paddingBlock: 'padding.compact',
      rounded: 'control',
      bg: 'bg.inverse.default',
      color: 'fg.onEmphasis.default',
      textStyle: 'detail',
      boxShadow: 'notification',
    },
  },
  variants: {
    size: {
      xs: {
        thumb: { '&::after': { width: 'icon.xs', height: 'icon.xs' } },
        valueText: { textStyle: 'body.s' },
        label: { textStyle: 'label.s' },
        marker: { textStyle: 'body.s' },
      },
      sm: {
        thumb: { '&::after': { width: 'icon.xs', height: 'icon.xs' } },
        valueText: { textStyle: 'detail' },
      },
      md: {
        thumb: { '&::after': { width: 'icon.xs', height: 'icon.xs' } },
      },
      lg: {
        track: {
          '&[data-orientation=horizontal]': { paddingBlockStart: 'padding.compact' },
          '&[data-orientation=vertical]': { paddingInlineStart: 'padding.compact' },
        },
        thumb: { '&::after': { width: 'icon.sm', height: 'icon.sm' } },
      },
      xl: {
        track: {
          '&[data-orientation=horizontal]': { paddingBlockStart: 'gap.inline' },
          '&[data-orientation=vertical]': { paddingInlineStart: 'gap.inline' },
        },
        thumb: {
          width: 'target.comfortable',
          height: 'target.comfortable',
          '&::after': { width: 'icon.md', height: 'icon.md' },
        },
        control: { minHeight: 'target.comfortable' },
        valueText: { textStyle: 'body.m' },
        label: { textStyle: 'label.m' },
        marker: { textStyle: 'body.m' },
      },
    },
  },
  defaultVariants: { size: 'md' },
});

// Label, track and value on one row (toolbars).
const inlineClass = css({
  gridTemplateColumns: '[auto minmax(0, 1fr) auto]',
  alignItems: 'center',
  rowGap: 'padding.none',
  '& > [data-part=label]': { gridColumn: '1', gridRow: '1', whiteSpace: 'nowrap' },
  '& > [data-part=control]': { gridColumn: '2', gridRow: '1' },
  '& > [data-part=value-text]': {
    gridColumn: '3',
    gridRow: '1',
    minWidth: '[6ch]',
    textAlign: 'end',
  },
});

export interface SliderProps {
  label: string;
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Text shown next to the label. Default the value. */
  format?: (value: number) => string;
  /** Double-clicking the slider resets it to this value. */
  resetTo?: number;
  size?: ControlSize;
  /** Label, track and value on a single row. */
  inline?: boolean;
  className?: string;
}

/** Picks a number from a range by dragging or with the arrow keys. */
export function Slider({
  label,
  value,
  onValueChange,
  min = 0,
  max = 100,
  step = 1,
  format = String,
  resetTo,
  size = 'md',
  inline,
  className,
}: SliderProps) {
  const service = useMachine(slider.machine, {
    id: useId(),
    value: [value],
    min,
    max,
    step,
    thumbAlignment: 'center',
    getAriaValueText: (details) => format(details.value),
    onValueChange: (details) => onValueChange(details.value[0] ?? value),
  });
  const api = slider.connect(service, normalizeProps);
  const s = sliderRecipe({ size });
  return (
    <div
      {...api.getRootProps()}
      className={cx(s.root, inline && inlineClass, className)}
      onDoubleClick={resetTo === undefined ? undefined : () => onValueChange(resetTo)}
    >
      <span {...api.getLabelProps()} className={s.label}>
        {label}
      </span>
      <output {...api.getValueTextProps()} className={s.valueText}>
        {format(value)}
      </output>
      <div {...api.getControlProps()} className={s.control}>
        <div {...api.getTrackProps()} className={s.track}>
          <div {...api.getRangeProps()} className={s.range} />
        </div>
        <div {...api.getThumbProps({ index: 0 })} className={s.thumb}>
          <input {...api.getHiddenInputProps({ index: 0 })} />
        </div>
      </div>
    </div>
  );
}
