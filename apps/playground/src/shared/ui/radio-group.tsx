import * as radio from '@zag-js/radio-group';
import { normalizeProps, useMachine } from '@zag-js/react';
import { createContext, use, useId } from 'react';
import type { ReactNode } from 'react';

import { cx, sva } from '#styled-system/css/index.js';

import type { ControlSize } from './button';

const radioGroupRecipe = sva({
  slots: ['root', 'label', 'item', 'itemText', 'itemControl', 'indicator', 'itemHiddenInput'],
  base: {
    itemHiddenInput: {},
    root: {
      position: 'relative',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'flex-start',
      gap: 'gap.related',
      color: 'fg.neutral.default',
      _horizontal: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 'gap.distinct',
      },
      _disabled: { color: 'fg.neutral.disabled' },
    },
    label: {
      color: 'fg.neutral.muted',
      _horizontal: { flexBasis: 'fill' },
    },
    item: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 'gap.related',
      minHeight: 'target.minimum',
      color: 'fg.neutral.default',
      cursor: 'pointer',
      _readOnly: { cursor: 'default' },
      _disabled: { color: 'fg.neutral.disabled', cursor: 'not-allowed' },
    },
    itemText: {
      userSelect: 'none',
    },
    itemControl: {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      rounded: 'pill',
      borderWidth: 'divider',
      borderStyle: 'solid',
      borderColor: 'border.neutral.strong',
      bg: 'bg.raised.default',
      outlineColor: 'border.focus.default',
      transitionProperty: 'common',
      transitionDuration: 'interaction',
      transitionTimingFunction: 'interaction',
      '&[data-active]:not([data-disabled], [data-readonly])': { transform: 'scale(0.9)' },
      // 점은 컨트롤 안쪽을 꽉 채운 원을 `scale`로 줄여 그립니다. 비율은 크기마다 점이 짝수 px
      // (xs 6, sm 8, md 10, lg 10, xl 14)가 되도록 `점 / 컨트롤 안쪽`으로 정합니다.
      // 이 크기에 맞는 크기 토큰은 없습니다. 가장 작은 `icon.xs`(12px)도 xs 컨트롤 안쪽(10px)보다
      // 크고, sm·md 안쪽(14px)에서는 1px 테두리만 남깁니다. 너비를 소수 px로 정하면 레이아웃 반올림에
      // 점이 한쪽으로 치우치지만, `scale`은 상자를 정가운데를 기준으로 줄이므로 점이 늘 가운데에 옵니다.
      // 체크할 때의 `transform` 애니메이션과는 따로 곱해집니다.
      '--radio-dot-scale': 'calc(6 / 10)',
      _after: {
        content: '""',
        width: 'fill',
        height: 'fill',
        scale: 'var(--radio-dot-scale)',
        rounded: 'pill',
        bg: 'bg.primary.default',
        opacity: 0,
        transform: 'scale(0.5)',
        transitionProperty: 'common',
        transitionDuration: 'interaction',
        transitionTimingFunction: 'interaction',
        pointerEvents: 'none',
        _highContrast: { bg: 'system.highlight' },
      },
      '&:is(:hover, [data-hover]):not([data-disabled], [data-readonly], [data-invalid], [aria-invalid=true], [data-state=checked])':
        { borderColor: 'fg.neutral.muted' },
      _checked: {
        borderColor: 'bg.primary.default',
        _highContrast: { borderColor: 'system.highlight' },
        _after: { opacity: 1, transform: 'scale(1)' },
        _invalid: { borderColor: 'bg.error.default' },
        _disabled: { borderColor: 'bg.primary.disabled', _after: { bg: 'bg.primary.disabled' } },
      },
      _focusVisible: {
        outlineStyle: 'solid',
        outlineWidth: 'focus',
        outlineOffset: 'padding.compact',
        outlineColor: 'border.focus.default',
      },
      _invalid: {
        borderColor: 'bg.error.default',
        outlineStyle: 'solid',
        outlineWidth: 'divider',
        outlineOffset: 'padding.none',
        outlineColor: 'bg.error.default',
        _after: { bg: 'bg.error.default' },
        _focusVisible: {
          outlineWidth: 'focus',
          outlineOffset: 'padding.compact',
          outlineColor: 'border.focus.default',
        },
      },
      _readOnly: {
        bg: 'bg.neutral.subtle',
        borderStyle: 'dashed',
      },
      _disabled: {
        bg: 'bg.raised.default',
        borderColor: 'border.neutral.muted',
        _highContrast: { borderColor: 'system.grayText' },
        _after: { bg: 'fg.neutral.disabled', _highContrast: { bg: 'system.grayText' } },
      },
    },
    indicator: {
      display: 'none',
      pointerEvents: 'none',
    },
  },
  variants: {
    size: {
      xs: {
        root: { textStyle: 'body.s' },
        label: { textStyle: 'label.s' },
        item: { gap: 'gap.inline', textStyle: 'label.s' },
        itemControl: { width: 'icon.xs', height: 'icon.xs' },
      },
      sm: {
        root: { textStyle: 'body.s' },
        label: { textStyle: 'label.s' },
        item: { gap: 'gap.inline', textStyle: 'label.s' },
        itemControl: { width: 'icon.sm', height: 'icon.sm', '--radio-dot-scale': 'calc(8 / 14)' },
      },
      md: {
        root: { textStyle: 'body.m' },
        label: { textStyle: 'label.s' },
        item: { textStyle: 'label.m' },
        itemControl: {
          width: 'icon.sm',
          height: 'icon.sm',
          '--radio-dot-scale': 'calc(10 / 14)',
        },
      },
      lg: {
        root: { textStyle: 'body.m' },
        label: { textStyle: 'label.s' },
        item: { textStyle: 'label.m' },
        itemControl: { width: 'icon.md', height: 'icon.md', '--radio-dot-scale': 'calc(10 / 18)' },
      },
      xl: {
        root: { textStyle: 'title.s' },
        label: { textStyle: 'label.m' },
        item: { textStyle: 'title.s' },
        itemControl: { width: 'icon.lg', height: 'icon.lg', '--radio-dot-scale': 'calc(14 / 22)' },
      },
    },
  },
  defaultVariants: { size: 'md' },
});

type Ctx = { api: radio.Api; s: ReturnType<typeof radioGroupRecipe> };
const RadioContext = createContext<Ctx | null>(null);

export interface RadioGroupProps {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  children: ReactNode;
  size?: ControlSize;
  /** Show the group label (screen readers always get it). */
  showLabel?: boolean;
  className?: string;
}

export function RadioGroup({
  label,
  value,
  onValueChange,
  children,
  size = 'md',
  showLabel = false,
  className,
}: RadioGroupProps) {
  const service = useMachine(radio.machine, {
    id: useId(),
    value,
    onValueChange: (d) => d.value !== null && onValueChange(d.value),
  });
  const api = radio.connect(service, normalizeProps);
  const s = radioGroupRecipe({ size });
  return (
    <RadioContext value={{ api, s }}>
      <div {...api.getRootProps()} className={cx(s.root, className)}>
        <span {...api.getLabelProps()} className={s.label} hidden={!showLabel}>
          {label}
        </span>
        {children}
      </div>
    </RadioContext>
  );
}

export interface RadioItemProps {
  value: string;
  children: ReactNode;
  className?: string;
  textClassName?: string;
}

export function RadioItem({ value, children, className, textClassName }: RadioItemProps) {
  const ctx = use(RadioContext);
  if (!ctx) throw new Error('RadioItem must be inside RadioGroup');
  const { api, s } = ctx;
  return (
    <label {...api.getItemProps({ value })} className={cx(s.item, className)}>
      <input {...api.getItemHiddenInputProps({ value })} />
      <span {...api.getItemControlProps({ value })} className={s.itemControl} />
      <span {...api.getItemTextProps({ value })} className={cx(s.itemText, textClassName)}>
        {children}
      </span>
    </label>
  );
}
