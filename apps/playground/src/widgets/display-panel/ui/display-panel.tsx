import { css } from '#styled-system/css/index.js';

import { Section, Slider, Switch, ToggleGroup } from '@/shared/ui';

export interface DisplayOptions {
  fillAlpha: number;
  showMasks: boolean;
  showTags: boolean;
  tagLook: 'badge' | 'outline';
  declutter: boolean;
  showCard: boolean;
  showImageLabel: boolean;
}

const s = {
  sub: css({
    paddingInlineStart: 'padding.surface',
    display: 'flex',
    flexDirection: 'column',
    gap: 'gap.related',
  }),
};

export function DisplayPanel({
  display: d,
  onDisplay,
}: {
  display: DisplayOptions;
  onDisplay: (patch: Partial<DisplayOptions>) => void;
}) {
  return (
    <Section title="Label display">
      <Slider
        label="Fill"
        min={0}
        max={0.8}
        step={0.01}
        value={d.fillAlpha}
        format={(v) => `${Math.round(v * 100)}%`}
        onValueChange={(fillAlpha) => onDisplay({ fillAlpha })}
      />
      <Switch checked={d.showMasks} onCheckedChange={(showMasks) => onDisplay({ showMasks })}>
        Show masks
      </Switch>
      <Switch checked={d.showTags} onCheckedChange={(showTags) => onDisplay({ showTags })}>
        Info tags (PixiJS decorator)
      </Switch>
      {d.showTags && (
        <div className={s.sub}>
          <ToggleGroup
            label="Info tag look"
            size="sm"
            value={d.tagLook}
            onValueChange={(tagLook) => onDisplay({ tagLook })}
            items={[
              ['badge', 'Badge'],
              ['outline', 'Outlined text'],
            ]}
          />
          <Switch checked={d.declutter} onCheckedChange={(declutter) => onDisplay({ declutter })}>
            Hide overlapping tags
          </Switch>
        </div>
      )}
      <Switch checked={d.showCard} onCheckedChange={(showCard) => onDisplay({ showCard })}>
        Selection card (HTML decorator)
      </Switch>
      <Switch
        checked={d.showImageLabel}
        onCheckedChange={(showImageLabel) => onDisplay({ showImageLabel })}
      >
        Label fixed to the image (HTML, scales with zoom)
      </Switch>
    </Section>
  );
}
