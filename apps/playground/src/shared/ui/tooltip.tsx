import * as tooltip from '@zag-js/tooltip';
import { normalizeProps, Portal, useMachine } from '@zag-js/react';
import { type HTMLAttributes, type ReactNode, useId } from 'react';

import { sva } from '#styled-system/css/index.js';

const tooltipRecipe = sva({
  slots: ['positioner', 'content'],
  base: {
    positioner: {
      zIndex: 'calc(var(--layer-base, 1000) + var(--layer-index, 0))',
    },
    content: {
      layerStyle: 'reveal',
      display: 'flex',
      alignItems: 'center',
      gap: 'gap.related',
      maxWidth: 'surface.overlayMax',
      paddingBlock: 'padding.compact',
      paddingInline: 'padding.control',
      rounded: 'overlay',
      borderWidth: 'divider',
      borderStyle: 'solid',
      borderColor: 'border.neutral.subtle',
      bg: 'bg.inverse.default',
      color: 'fg.onEmphasis.default',
      boxShadow: 'overlay',
      textStyle: 'body.s',
    },
  },
});

export type Placement = 'top' | 'bottom' | 'left' | 'right';

export interface TooltipProps {
  content: ReactNode;
  placement?: Placement;
  /** Gets the trigger props: spread them on the element that shows the tip. */
  children: (trigger: HTMLAttributes<HTMLElement>) => ReactNode;
}

/** A short label shown on hover / focus (icon buttons, truncated text). */
export function Tooltip({ content, placement = 'top', children }: TooltipProps) {
  const service = useMachine(tooltip.machine, {
    id: useId(),
    openDelay: 300,
    closeDelay: 0,
    positioning: { placement, gutter: 8 },
  });
  const api = tooltip.connect(service, normalizeProps);
  const s = tooltipRecipe();
  return (
    <>
      {children(api.getTriggerProps() as HTMLAttributes<HTMLElement>)}
      {api.open && (
        <Portal>
          <div {...api.getPositionerProps()} className={s.positioner}>
            <div {...api.getContentProps()} className={s.content}>
              {content}
            </div>
          </div>
        </Portal>
      )}
    </>
  );
}
