import type { ReactNode } from 'react';

import { cx, sva } from '#styled-system/css/index.js';

import type { ControlSize } from './button';

const toggleGroupRecipe = sva({
  slots: ['root', 'item'],
  base: {
    root: {
      position: 'relative',
      display: 'inline-flex',
      alignSelf: 'flex-start',
      alignItems: 'stretch',
      gap: 'padding.none',
      minHeight: 'target.minimum',
      rounded: 'control',
      bg: 'bg.secondary.default',
      _after: {
        content: '""',
        position: 'absolute',
        inset: 'padding.none',
        rounded: 'control',
        borderWidth: 'divider',
        borderStyle: 'solid',
        borderColor: 'border.neutral.default',
        pointerEvents: 'none',
      },
      _vertical: {
        flexDirection: 'column',
        alignItems: 'stretch',
      },
      _focusVisible: {
        outlineStyle: 'solid',
        outlineWidth: 'focus',
        outlineOffset: 'padding.compact',
        outlineColor: 'border.focus.default',
      },
      _disabled: { bg: 'bg.neutral.muted', _after: { borderColor: 'border.neutral.muted' } },
    },
    item: {
      position: 'relative',
      '&[aria-label]:has(> svg)': { paddingInline: 'padding.none' },
      '& > svg': { flexShrink: 0 },
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 'gap.inline',
      flexShrink: 0,
      minHeight: 'target.minimum',
      minWidth: 'target.minimum',
      rounded: 'control',
      borderWidth: 'divider',
      borderStyle: 'solid',
      borderColor: 'bg.transparent.default',
      bg: 'bg.transparent.default',
      color: 'fg.neutral.muted',
      cursor: 'pointer',
      userSelect: 'none',
      transitionProperty: 'colors',
      transitionDuration: 'interaction',
      transitionTimingFunction: 'interaction',
      outlineColor: 'border.focus.default',
      '&:not(:disabled, [data-disabled], [data-state=on]):hover': {
        bg: 'bg.secondary.hover',
        color: 'fg.neutral.default',
      },
      '&:not(:disabled, [data-disabled], [data-state=on]):active': {
        bg: 'bg.secondary.active',
        color: 'fg.onSecondary.default',
      },
      '&[data-state=on]': {
        zIndex: '1',
        bg: 'bg.primary.subtle',
        borderColor: 'bg.primary.default',
        color: 'fg.primary.default',
        _highContrast: {
          bg: 'system.highlight',
          color: 'system.highlightText',
          borderColor: 'system.highlight',
        },
      },
      _focusVisible: {
        outlineStyle: 'solid',
        outlineWidth: 'focus',
        outlineOffset: '-padding.compact',
        outlineColor: 'border.focus.default',
      },
      _disabled: {
        color: 'fg.neutral.disabled',
        cursor: 'not-allowed',
        _highContrast: { color: 'system.grayText', borderColor: 'system.grayText' },
        '&[data-state=on]': {
          bg: 'bg.neutral.subtle',
          borderColor: 'border.neutral.muted',
          color: 'fg.neutral.disabled',
        },
      },
    },
  },
  variants: {
    size: {
      xs: {
        root: { textStyle: 'body.s' },
        item: {
          '&[aria-label]:has(> svg)': { width: 'control.xs', height: 'control.xs' },
          '& > svg': { width: 'icon.xs', height: 'icon.xs' },
          minHeight: 'control.xs',
          paddingInline: 'padding.control',
          textStyle: 'body.s',
        },
      },
      sm: {
        root: { textStyle: 'body.m' },
        item: {
          '&[aria-label]:has(> svg)': { width: 'control.sm', height: 'control.sm' },
          '& > svg': { width: 'icon.sm', height: 'icon.sm' },
          minHeight: 'control.sm',
          paddingInline: 'padding.control',
          textStyle: 'body.m',
        },
      },
      md: {
        root: { textStyle: 'body.m' },
        item: {
          '&[aria-label]:has(> svg)': { width: 'control.md', height: 'control.md' },
          '& > svg': { width: 'icon.sm', height: 'icon.sm' },
          minHeight: 'control.md',
          paddingInline: 'padding.overlay',
          textStyle: 'body.m',
        },
      },
      lg: {
        root: { textStyle: 'body.m' },
        item: {
          '&[aria-label]:has(> svg)': { width: 'control.lg', height: 'control.lg' },
          '& > svg': { width: 'icon.md', height: 'icon.md' },
          minHeight: 'control.lg',
          paddingInline: 'padding.surface',
          textStyle: 'body.m',
        },
      },
      xl: {
        root: { textStyle: 'title.s' },
        item: {
          '&[aria-label]:has(> svg)': { width: 'control.xl', height: 'control.xl' },
          '& > svg': { width: 'icon.lg', height: 'icon.lg' },
          minHeight: 'control.xl',
          paddingInline: 'padding.surface',
          textStyle: 'title.s',
        },
      },
    },
  },
  defaultVariants: { size: 'md' },
});

export interface ToggleGroupProps<T extends string> {
  label: string;
  value: T;
  onValueChange: (value: T) => void;
  items: readonly (readonly [value: T, label: ReactNode])[];
  size?: ControlSize;
  className?: string;
}

/** One-of-many as a segmented row of toggles. */
export function ToggleGroup<T extends string>({
  label,
  value,
  onValueChange,
  items,
  size = 'sm',
  className,
}: ToggleGroupProps<T>) {
  const s = toggleGroupRecipe({ size });
  return (
    <fieldset aria-label={label} className={cx(s.root, className)}>
      {items.map(([option, text]) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          data-state={value === option ? 'on' : 'off'}
          className={s.item}
          onClick={() => onValueChange(option)}
        >
          {text}
        </button>
      ))}
    </fieldset>
  );
}
