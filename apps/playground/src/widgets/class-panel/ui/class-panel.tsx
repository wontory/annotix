import { css } from '#styled-system/css/index.js';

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

/** Picks the class for new labels, and shows or hides the labels of each class. */
export function ClassPanel({
  classId,
  onClassId,
  counts,
  hidden,
  onToggleHidden,
  flashed,
}: ClassPanelProps) {
  return (
    <Section title="Classes">
      <RadioGroup label="Class" value={classId} onValueChange={onClassId}>
        {CLASSES.map((labelClass, i) => {
          const off = hidden.has(labelClass.id);
          return (
            <div
              key={labelClass.id}
              className={s.row}
              data-hidden={off ? '' : undefined}
              data-flash={flashed === labelClass.id ? '' : undefined}
            >
              <RadioItem value={labelClass.id} className={s.item} textClassName={s.text}>
                <span className={s.swatch} style={{ background: hex(labelClass.color) }} />
                {labelClass.name}
                <Badge size="xs" className={s.count}>
                  {(counts.get(labelClass.id) ?? 0).toLocaleString()}
                </Badge>
                <Kbd>{i + 1}</Kbd>
              </RadioItem>
              <Button
                variant="ghost"
                tone={off ? 'warning' : 'neutral'}
                aria-label={`${off ? 'Show' : 'Hide'} ${labelClass.name}`}
                onClick={() => onToggleHidden(labelClass.id)}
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
