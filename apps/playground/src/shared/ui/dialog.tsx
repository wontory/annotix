import * as dialog from '@zag-js/dialog';
import { normalizeProps, Portal, useMachine } from '@zag-js/react';
import { useId } from 'react';
import type { ReactNode } from 'react';

import { sva } from '#styled-system/css/index.js';

const dialogRecipe = sva({
  slots: ['trigger', 'backdrop', 'positioner', 'content', 'title', 'description', 'closeTrigger'],
  base: {
    trigger: { minWidth: 'target.minimum' },
    backdrop: {
      layerStyle: 'scrim',
      zIndex: 'calc(var(--layer-base, 1000) + var(--layer-index, 0) - 1)',
      position: 'fixed',
      insetBlock: 'padding.none',
      insetInline: 'padding.none',
      bg: 'bg.inverse.default',
    },
    positioner: {
      position: 'fixed',
      zIndex: 'calc(var(--layer-base, 1000) + var(--layer-index, 0))',
      insetBlock: 'padding.none',
      insetInline: 'padding.none',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 'padding.surface',
    },
    content: {
      layerStyle: 'reveal',
      zIndex: 'calc(var(--layer-base, 1000) + var(--layer-index, 0))',
      position: 'relative',
      display: 'flex',
      flexDirection: 'column',
      gap: 'rhythm.tight',
      // 대화상자는 surface.modal까지 주어진 너비를 모두 씁니다. overlayMax는 Menu와 Popover의 너비라서
      // 320px에서는 제목, 문단, 동작 두 개가 비좁았습니다.
      width: 'fill',
      minWidth: 'surface.overlayMin',
      maxWidth: 'surface.modal',
      maxHeight: 'fill',
      overflowY: 'auto',
      padding: 'rhythm.normal',
      rounded: 'panel',
      borderWidth: 'divider',
      borderStyle: 'solid',
      borderColor: 'border.neutral.subtle',
      bg: 'bg.overlay.default',
      color: 'fg.neutral.default',
      boxShadow: 'modal',
      _focusVisible: {
        outlineStyle: 'solid',
        outlineWidth: 'focus',
        outlineOffset: 'padding.compact',
        outlineColor: 'border.focus.default',
      },
    },
    title: {
      margin: 'padding.none',
      textStyle: 'title.s',
      textWrap: 'balance',
      color: 'fg.neutral.default',
      '[data-scope=dialog][data-part=content]:has(> [data-part=close-trigger]) > &': {
        paddingInlineEnd: 'gap.section',
      },
    },
    description: {
      margin: 'padding.none',
      textStyle: 'body.m',
      color: 'fg.neutral.muted',
    },
    // content 바로 안의 close trigger(아이콘)만 흐름에서 빼 top-end에 고정합니다; 제목은 그 자리만큼
    // paddingInlineEnd로 비워 둡니다. footer의 close trigger(`asChild`)는 직계 자식이 아니라 흐름에 남습니다.
    closeTrigger: {
      '[data-scope=dialog][data-part=content] > &': { position: 'absolute' },
    },
  },
  variants: {
    size: {
      xs: {
        closeTrigger: { insetBlockStart: 'padding.control', insetInlineEnd: 'padding.control' },
        content: { padding: 'padding.overlay', gap: 'gap.inline' },
        title: { textStyle: 'title.xs' },
        description: { textStyle: 'detail' },
      },
      sm: {
        closeTrigger: { insetBlockStart: 'padding.overlay', insetInlineEnd: 'padding.overlay' },
        content: { padding: 'padding.surface', gap: 'gap.related' },
        title: { textStyle: 'title.xs' },
        description: { textStyle: 'detail' },
      },
      md: {
        closeTrigger: { insetBlockStart: 'padding.surface', insetInlineEnd: 'padding.surface' },
        content: { padding: 'rhythm.normal', gap: 'rhythm.tight' },
        title: { textStyle: 'title.s' },
      },
      lg: {
        closeTrigger: { insetBlockStart: 'rhythm.normal', insetInlineEnd: 'rhythm.normal' },
        content: { padding: 'gap.section', gap: 'gap.distinct' },
        title: { textStyle: 'title.s' },
      },
      xl: {
        closeTrigger: { insetBlockStart: 'rhythm.normal', insetInlineEnd: 'rhythm.normal' },
        content: { padding: 'gap.section', gap: 'gap.distinct' },
        title: { textStyle: 'title.m' },
      },
    },
  },
  defaultVariants: { size: 'md' },
});

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

export function Dialog({ open, onOpenChange, title, children, footer }: DialogProps) {
  const service = useMachine(dialog.machine, {
    id: useId(),
    open,
    onOpenChange: (d) => onOpenChange(d.open),
  });
  const api = dialog.connect(service, normalizeProps);
  if (!api.open) return null;
  const s = dialogRecipe({ size: 'md' });
  return (
    <Portal>
      <div {...api.getBackdropProps()} className={s.backdrop} />
      <div {...api.getPositionerProps()} className={s.positioner}>
        <div {...api.getContentProps()} className={s.content}>
          <h2 {...api.getTitleProps()} className={s.title}>
            {title}
          </h2>
          {children}
          {footer}
        </div>
      </div>
    </Portal>
  );
}
