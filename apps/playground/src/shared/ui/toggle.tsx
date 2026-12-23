import type { ButtonHTMLAttributes } from 'react';

import { cx, sva } from '#styled-system/css/index.js';

import type { ControlSize } from './button';

const toggleRecipe = sva({
  slots: ['root', 'indicator'],
  base: {
    root: {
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
      borderColor: 'border.neutral.default',
      bg: 'bg.raised.default',
      color: 'fg.neutral.muted',
      cursor: 'pointer',
      userSelect: 'none',
      transitionProperty: 'common',
      transitionDuration: 'interaction',
      transitionTimingFunction: 'interaction',
      outlineColor: 'border.focus.default',
      '&:not(:disabled, [data-disabled], [data-state=on]):hover': {
        bg: 'bg.secondary.hover',
        color: 'fg.neutral.default',
      },
      '&:not(:disabled, [data-disabled]):active': { transform: 'scale(0.96)' },
      _pressed: {
        bg: 'bg.primary.subtle',
        color: 'fg.primary.default',
        borderColor: 'bg.primary.default',
        _highContrast: {
          bg: 'system.highlight',
          color: 'system.highlightText',
          borderColor: 'system.highlight',
        },
      },
      _focusVisible: {
        outlineStyle: 'solid',
        outlineWidth: 'focus',
        outlineOffset: 'padding.compact',
        outlineColor: 'border.focus.default',
      },
      _disabled: {
        bg: 'bg.neutral.subtle',
        borderColor: 'border.neutral.muted',
        color: 'fg.neutral.disabled',
        cursor: 'not-allowed',
        _highContrast: { color: 'system.grayText', borderColor: 'system.grayText' },
        _pressed: { bg: 'bg.neutral.muted', color: 'fg.neutral.disabled' },
      },
    },
    indicator: {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      pointerEvents: 'none',
      '&[data-state=off]': { display: 'none' },
    },
  },
  variants: {
    size: {
      xs: {
        root: {
          '&[aria-label]:has(> svg)': { width: 'control.xs', height: 'control.xs' },
          '& > svg': { width: 'icon.xs', height: 'icon.xs' },
          minHeight: 'control.xs',
          paddingInline: 'padding.compact',
          textStyle: 'body.s',
        },
        indicator: { '& svg': { width: 'icon.xs', height: 'icon.xs' } },
      },
      sm: {
        root: {
          '&[aria-label]:has(> svg)': { width: 'control.sm', height: 'control.sm' },
          '& > svg': { width: 'icon.sm', height: 'icon.sm' },
          minHeight: 'control.sm',
          paddingInline: 'padding.control',
          textStyle: 'body.m',
        },
        indicator: { '& svg': { width: 'icon.sm', height: 'icon.sm' } },
      },
      md: {
        root: {
          '&[aria-label]:has(> svg)': { width: 'control.md', height: 'control.md' },
          '& > svg': { width: 'icon.sm', height: 'icon.sm' },
          minHeight: 'control.md',
          paddingInline: 'padding.overlay',
          textStyle: 'body.m',
        },
        indicator: { '& svg': { width: 'icon.sm', height: 'icon.sm' } },
      },
      lg: {
        root: {
          '&[aria-label]:has(> svg)': { width: 'control.lg', height: 'control.lg' },
          '& > svg': { width: 'icon.md', height: 'icon.md' },
          minHeight: 'control.lg',
          paddingInline: 'padding.surface',
          textStyle: 'body.m',
        },
        indicator: { '& svg': { width: 'icon.md', height: 'icon.md' } },
      },
      xl: {
        root: {
          '&[aria-label]:has(> svg)': { width: 'control.xl', height: 'control.xl' },
          '& > svg': { width: 'icon.lg', height: 'icon.lg' },
          minHeight: 'control.xl',
          paddingInline: 'padding.surface',
          textStyle: 'title.s',
        },
        indicator: { '& svg': { width: 'icon.lg', height: 'icon.lg' } },
      },
    },
  },
  defaultVariants: { size: 'md' },
});

export interface ToggleProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> {
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  size?: ControlSize;
}

/** A button that stays pressed (`aria-pressed`), e.g. the active tool. */
export function Toggle({
  pressed,
  onPressedChange,
  size = 'sm',
  className,
  ...props
}: ToggleProps) {
  return (
    <button
      type="button"
      {...props}
      aria-pressed={pressed}
      data-state={pressed ? 'on' : 'off'}
      onClick={() => onPressedChange(!pressed)}
      className={cx(toggleRecipe({ size }).root, className)}
    />
  );
}
