import { css, cx } from '#styled-system/css/index.js';

import { CLASSES } from '@/entities/annotation';
import { hex } from '@/shared/lib';
import { Badge, Icon, Kbd, RadioGroup, RadioItem, Section } from '@/shared/ui';

const s = {
  row: css({
    alignSelf: 'stretch',
    display: 'flex',
    alignItems: 'center',
    gap: 'gap.inline',
    rounded: 'control',
    paddingInlineEnd: 'padding.compact',
    '&[data-hidden] label': { opacity: 0.45 },
    '&[data-flash]': {
      animation: 'classFlash 1s ease-out',
      _motionReduce: { animation: 'none', bg: 'bg.primary.subtle' },
    },
  }),
  item: css({ flex: '1', minWidth: '0' }),
  text: css({ flex: '1', display: 'flex', alignItems: 'center', gap: 'gap.inline', minWidth: '0' }),
  swatch: css({ flexShrink: 0, width: 'icon.xs', height: 'icon.xs', rounded: 'inset' }),
  count: css({ marginInlineStart: 'auto', fontVariantNumeric: 'tabular-nums' }),
  eye: css({
    display: 'inline-grid',
    placeItems: 'center',
    width: 'control.sm',
    height: 'control.sm',
    flexShrink: 0,
    border: 'none',
    bg: 'bg.transparent.default',
    color: 'fg.neutral.subtle',
    textStyle: 'body.s',
    rounded: 'control',
    cursor: 'pointer',
    _hover: { color: 'fg.neutral.default', bg: 'bg.secondary.hover' },
    _focusVisible: {
      outlineStyle: 'solid',
      outlineWidth: 'focus',
      outlineColor: 'border.focus.default',
    },
  }),
};

export interface ClassPanelProps {
  classId: string;
  onClassId: (id: string) => void;
  counts: ReadonlyMap<string, number>;
  hidden: ReadonlySet<string>;
  onToggleHidden: (id: string) => void;
  /** The class just picked by number key: its row glows for a moment. */
  flashed: string | undefined;
}

export function ClassPanel(p: ClassPanelProps) {
  return (
    <Section title="클래스">
      <RadioGroup label="클래스" value={p.classId} onValueChange={p.onClassId}>
        {CLASSES.map((c, i) => {
          const off = p.hidden.has(c.id);
          return (
            <div
              key={c.id}
              className={cx('class-row', s.row)}
              data-hidden={off ? '' : undefined}
              data-flash={p.flashed === c.id ? '' : undefined}
            >
              <RadioItem value={c.id} className={s.item} textClassName={s.text}>
                <span className={s.swatch} style={{ background: hex(c.color) }} />
                {c.name}
                <Badge size="xs" className={s.count}>
                  {(p.counts.get(c.id) ?? 0).toLocaleString()}
                </Badge>
                <Kbd>{i + 1}</Kbd>
              </RadioItem>
              <button
                type="button"
                className={s.eye}
                aria-pressed={!off}
                aria-label={`${c.name} ${off ? '보이기' : '숨기기'}`}
                onClick={() => p.onToggleHidden(c.id)}
              >
                <Icon name={off ? 'hide' : 'show'} />
              </button>
            </div>
          );
        })}
      </RadioGroup>
    </Section>
  );
}
