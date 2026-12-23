import type { ReactNode } from 'react';

import { cx, sva } from '#styled-system/css/index.js';

const alertRecipe = sva({
  slots: ['root', 'indicator', 'title', 'description'],
  base: {
    root: {
      display: 'grid',
      gridTemplateColumns: 'auto minmax(0, 1fr)',
      rowGap: 'gap.inline',
      alignItems: 'start',
      width: 'fill',
      rounded: 'control',
      borderWidth: 'divider',
      borderStyle: 'solid',
      color: 'fg.neutral.default',
      '&:not(:has(> [data-part="indicator"]))': { gridTemplateColumns: 'minmax(0, 1fr)' },
      '&[data-tone="info"]': { bg: 'bg.info.subtle', borderColor: 'border.info.default' },
      '&[data-tone="success"]': { bg: 'bg.success.subtle', borderColor: 'border.success.default' },
      '&[data-tone="warning"]': { bg: 'bg.warning.subtle', borderColor: 'border.warning.default' },
      '&[data-tone="danger"]': { bg: 'bg.error.subtle', borderColor: 'border.error.default' },
      _highContrast: { borderColor: 'system.canvasText' },
    },
    indicator: {
      display: 'inline-flex',
      gridColumn: '1',
      gridRow: 'span 2',
      flexShrink: 0,
      '--alert-icon-nudge': 'calc((1lh - var(--alert-icon)) / 2)',
      marginBlockStart: 'var(--alert-icon-nudge)',
      '&[data-tone="info"]': { color: 'fg.info.default' },
      '&[data-tone="success"]': { color: 'fg.success.default' },
      '&[data-tone="warning"]': { color: 'fg.warning.default' },
      '&[data-tone="danger"]': { color: 'fg.error.default' },
    },
    title: {
      gridColumn: '-2',
      margin: 'padding.none',
      color: 'fg.neutral.default',
      textWrap: 'balance',
    },
    description: {
      gridColumn: '-2',
      margin: 'padding.none',
      color: 'fg.neutral.default',
    },
  },
  variants: {
    size: {
      xs: {
        root: {
          padding: 'padding.control',
          columnGap: 'gap.inline',
          textStyle: 'detail',
          '--alert-icon': 'token(sizes.icon.xs)',
        },
        indicator: { '& svg': { width: 'icon.xs', height: 'icon.xs' } },
        title: { textStyle: 'title.xs' },
        description: { textStyle: 'detail' },
      },
      sm: {
        root: {
          padding: 'padding.control',
          columnGap: 'gap.related',
          textStyle: 'body.m',
          '--alert-icon': 'token(sizes.icon.sm)',
        },
        indicator: { '& svg': { width: 'icon.sm', height: 'icon.sm' } },
        title: { textStyle: 'title.xs' },
        description: { textStyle: 'detail' },
      },
      md: {
        root: {
          padding: 'padding.overlay',
          columnGap: 'gap.related',
          textStyle: 'body.m',
          '--alert-icon': 'token(sizes.icon.sm)',
        },
        indicator: { '& svg': { width: 'icon.sm', height: 'icon.sm' } },
        title: { textStyle: 'title.xs' },
        description: { textStyle: 'body.m' },
      },
      lg: {
        root: {
          padding: 'padding.surface',
          columnGap: 'gap.related',
          textStyle: 'body.m',
          '--alert-icon': 'token(sizes.icon.md)',
        },
        indicator: { '& svg': { width: 'icon.md', height: 'icon.md' } },
        title: { textStyle: 'title.xs' },
        description: { textStyle: 'body.m' },
      },
      xl: {
        root: {
          padding: 'padding.surface',
          columnGap: 'rhythm.tight',
          textStyle: 'title.s',
          '--alert-icon': 'token(sizes.icon.lg)',
        },
        indicator: { '& svg': { width: 'icon.lg', height: 'icon.lg' } },
        title: { textStyle: 'title.s' },
        description: { textStyle: 'body.m' },
      },
    },
  },
  defaultVariants: { size: 'md' },
});

export interface AlertProps {
  tone?: 'info' | 'success' | 'warning' | 'danger';
  title: ReactNode;
  children?: ReactNode;
  className?: string;
}

/** A status message. Rendered as `<output>`, so it is announced as a live status. */
export function Alert({ tone = 'info', title, children, className }: AlertProps) {
  const s = alertRecipe({ size: 'sm' });
  return (
    <output data-tone={tone} className={cx(s.root, className)}>
      <p data-tone={tone} className={s.title}>
        {title}
      </p>
      {children && <div className={s.description}>{children}</div>}
    </output>
  );
}
