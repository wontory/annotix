import type { ReactNode } from 'react';

import { cx, sva } from '#styled-system/css/index.js';

const kbdRecipe = sva({
  slots: ['root'],
  base: {
    root: {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      rounded: 'control',
      borderWidth: 'divider',
      borderStyle: 'solid',
      borderColor: 'border.neutral.default',
      borderBlockEndWidth: 'emphasis',
      bg: 'bg.raised.default',
      color: 'fg.neutral.default',
      // Key names are text typed into a machine, so every size uses the `code` role.
      textStyle: 'code',
      whiteSpace: 'nowrap',
      '&:has(> kbd)': {
        gap: 'gap.inline',
        borderWidth: 'none',
        bg: 'bg.transparent.default',
        paddingInline: 'padding.none',
      },
    },
  },
  variants: {
    size: {
      // The text has the same `code` role at every size, so sizes differ in height and side padding.
      // xs is just the line height (18px plus 3px of border); the rest follow the control heights.
      xs: {
        root: { paddingInline: 'padding.compact' },
      },
      sm: {
        root: { paddingInline: 'padding.compact', minHeight: 'control.xs' },
      },
      md: {
        root: { paddingInline: 'padding.control', minHeight: 'control.xs' },
      },
      lg: {
        root: { paddingInline: 'padding.control', minHeight: 'control.sm' },
      },
      xl: {
        root: { paddingInline: 'padding.overlay', minHeight: 'control.md' },
      },
    },
  },
  defaultVariants: { size: 'md' },
});

const kbdClass = kbdRecipe({ size: 'xs' }).root;

export interface KbdProps {
  children: ReactNode;
  className?: string;
}

/** The name of a key, or of a combination such as `Ctrl+Z`. */
export function Kbd({ children, className }: KbdProps) {
  return <kbd className={cx(kbdClass, className)}>{children}</kbd>;
}
