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

export interface DisplayPanelProps {
  display: DisplayOptions;
  onDisplay: (patch: Partial<DisplayOptions>) => void;
}

/** How labels look: fill, masks, info tags, the selection card and text fixed to the image. */
export function DisplayPanel({ display, onDisplay }: DisplayPanelProps) {
  return (
    <Section title="Label display">
      <Slider
        label="Fill"
        min={0}
        max={0.8}
        step={0.01}
        value={display.fillAlpha}
        format={(value) => `${Math.round(value * 100)}%`}
        onValueChange={(fillAlpha) => onDisplay({ fillAlpha })}
      />
      <Switch checked={display.showMasks} onCheckedChange={(showMasks) => onDisplay({ showMasks })}>
        Show masks
      </Switch>
      <Switch checked={display.showTags} onCheckedChange={(showTags) => onDisplay({ showTags })}>
        Info tags (PixiJS decorator)
      </Switch>
      {display.showTags && (
        <div className={s.sub}>
          <ToggleGroup
            label="Info tag look"
            value={display.tagLook}
            onValueChange={(tagLook) => onDisplay({ tagLook })}
            items={[
              ['badge', 'Badge'],
              ['outline', 'Outlined text'],
            ]}
          />
          <Switch
            checked={display.declutter}
            onCheckedChange={(declutter) => onDisplay({ declutter })}
          >
            Hide overlapping tags
          </Switch>
        </div>
      )}
      <Switch checked={display.showCard} onCheckedChange={(showCard) => onDisplay({ showCard })}>
        Selection card (HTML decorator)
      </Switch>
      <Switch
        checked={display.showImageLabel}
        onCheckedChange={(showImageLabel) => onDisplay({ showImageLabel })}
      >
        Label fixed to the image (HTML, scales with zoom)
      </Switch>
    </Section>
  );
}
