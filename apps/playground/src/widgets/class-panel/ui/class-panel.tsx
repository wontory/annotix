import { css, cx } from '#styled-system/css/index.js';

import { CLASSES } from '@/entities/annotation';
import { hex } from '@/shared/lib';
import { Badge, Button, Icon, Kbd, RadioGroup, RadioItem, Section } from '@/shared/ui';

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

export function ClassPanel(props: ClassPanelProps) {
  return (
    <Section title="Classes">
      <RadioGroup label="Class" value={props.classId} onValueChange={props.onClassId}>
        {CLASSES.map((c, i) => {
          const off = props.hidden.has(c.id);
          return (
            <div
              key={c.id}
              className={cx('class-row', s.row)}
              data-hidden={off ? '' : undefined}
              data-flash={props.flashed === c.id ? '' : undefined}
            >
              <RadioItem value={c.id} className={s.item} textClassName={s.text}>
                <span className={s.swatch} style={{ background: hex(c.color) }} />
                {c.name}
                <Badge size="xs" className={s.count}>
                  {(props.counts.get(c.id) ?? 0).toLocaleString()}
                </Badge>
                <Kbd>{i + 1}</Kbd>
              </RadioItem>
              <Button
                variant="ghost"
                tone={off ? 'warning' : 'neutral'}
                aria-pressed={!off}
                aria-label={`${off ? 'Show' : 'Hide'} ${c.name}`}
                onClick={() => props.onToggleHidden(c.id)}
              >
                <Icon name={off ? 'hide' : 'show'} />
              </Button>
            </div>
          );
        })}
      </RadioGroup>
    </Section>
  );
}
