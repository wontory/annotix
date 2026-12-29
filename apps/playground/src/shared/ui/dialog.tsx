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
      // A dialog uses all the width it is given up to surface.modal. overlayMax is the width of menus
      // and popovers: 320px was tight for a title, a paragraph and two actions.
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
    // Only a close trigger (icon) directly in the content leaves the flow for the top end; the title
    // keeps room for it with paddingInlineEnd. One in the footer is no direct child, so it stays.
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

/** A modal dialog. Esc and a click outside ask to close it through `onOpenChange`. */
export function Dialog({ open, onOpenChange, title, children, footer }: DialogProps) {
  const service = useMachine(dialog.machine, {
    id: useId(),
    open,
    onOpenChange: (details) => onOpenChange(details.open),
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
