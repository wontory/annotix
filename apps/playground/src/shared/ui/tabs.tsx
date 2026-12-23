import { normalizeProps, useMachine } from '@zag-js/react';
import * as tabs from '@zag-js/tabs';
import { useId } from 'react';
import type { ReactNode } from 'react';

import { cx, sva } from '#styled-system/css/index.js';

const tabsRecipe = sva({
  slots: ['root', 'list', 'trigger', 'content', 'indicator'],
  base: {
    root: {
      display: 'flex',
      flexDirection: 'column',
      minHeight: '0',
      color: 'fg.neutral.default',
    },
    list: {
      position: 'relative',
      display: 'flex',
      alignItems: 'center',
      gap: 'gap.distinct',
      flexShrink: 0,
      paddingInline: 'padding.surface',
      borderBlockEndWidth: 'divider',
      borderBlockEndStyle: 'solid',
      borderColor: 'border.neutral.muted',
    },
    trigger: {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 'gap.inline',
      minHeight: 'control.lg',
      minWidth: 'target.minimum',
      paddingInline: 'padding.none',
      border: 'none',
      bg: 'bg.transparent.default',
      rounded: 'control',
      color: 'fg.neutral.subtle',
      textStyle: 'label.m',
      cursor: 'pointer',
      outlineColor: 'border.focus.default',
      transitionProperty: 'colors',
      transitionDuration: 'interaction',
      transitionTimingFunction: 'interaction',
      '&:not(:disabled, [data-disabled], [data-selected]):hover': { color: 'fg.neutral.default' },
      _selected: { color: 'fg.primary.default' },
      _focusVisible: {
        outlineStyle: 'solid',
        outlineWidth: 'focus',
        outlineOffset: 'padding.compact',
        outlineColor: 'border.focus.default',
      },
    },
    content: {
      flex: '1',
      minHeight: '0',
      overflowY: 'auto',
      display: 'flex',
      flexDirection: 'column',
      gap: 'gap.distinct',
      padding: 'padding.surface',
      _focusVisible: {
        outlineStyle: 'solid',
        outlineWidth: 'focus',
        outlineOffset: '[-2px]',
        outlineColor: 'border.focus.default',
      },
      '&[hidden]': { display: 'none' },
    },
    indicator: {
      position: 'absolute',
      width: 'var(--width)',
      height: 'var(--height)',
      insetInlineStart: 'var(--left)',
      insetBlockStart: 'var(--top)',
      borderStyle: 'solid',
      borderWidth: 'none',
      borderBlockEndWidth: 'emphasis',
      borderColor: 'bg.primary.default',
      pointerEvents: 'none',
      '--transition-duration': '{durations.reveal}',
      '--transition-timing-function': '{easings.interaction}',
      _highContrast: { borderColor: 'system.highlight' },
    },
  },
});

export interface TabItem {
  value: string;
  label: ReactNode;
  content: ReactNode;
}

export interface TabsProps {
  label: string;
  items: TabItem[];
  value: string;
  onValueChange: (value: string) => void;
  className?: string;
}

/**
 * Tabs whose panels all stay mounted: a hidden panel keeps its state (scroll, inputs) and
 * keeps measuring, so switching back is instant.
 */
export function Tabs({ label, items, value, onValueChange, className }: TabsProps) {
  const service = useMachine(tabs.machine, {
    id: useId(),
    value,
    onValueChange: (d) => onValueChange(d.value),
  });
  const api = tabs.connect(service, normalizeProps);
  const s = tabsRecipe();
  return (
    <div {...api.getRootProps()} className={cx(s.root, className)}>
      <div {...api.getListProps()} aria-label={label} className={s.list}>
        {items.map((t) => (
          <button key={t.value} {...api.getTriggerProps({ value: t.value })} className={s.trigger}>
            {t.label}
          </button>
        ))}
        <span {...api.getIndicatorProps()} className={s.indicator} />
      </div>
      {items.map((t) => (
        <div key={t.value} {...api.getContentProps({ value: t.value })} className={s.content}>
          {t.content}
        </div>
      ))}
    </div>
  );
}
