import type { HTMLAttributes } from 'react';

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
      // 키 이름은 기계에 입력하는 텍스트이므로 모든 크기에서 `code` 역할을 씁니다.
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
      // 글자는 모든 크기에서 같은 `code` 역할이므로, 크기는 키캡의 높이와 좌우 여백으로 나눕니다.
      // xs는 글자 줄 높이 그대로(18px에 테두리 3px)이고, 그 위로 컨트롤 높이 척도를 따릅니다.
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

export function Kbd({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <kbd {...props} className={cx(kbdClass, className)} />;
}
