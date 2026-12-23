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
    <Section title="레이블 표시">
      <Slider
        label="채우기"
        min={0}
        max={0.8}
        step={0.01}
        value={d.fillAlpha}
        format={(v) => `${Math.round(v * 100)}%`}
        onValueChange={(fillAlpha) => onDisplay({ fillAlpha })}
      />
      <Switch checked={d.showMasks} onCheckedChange={(showMasks) => onDisplay({ showMasks })}>
        마스크 표시
      </Switch>
      <Switch checked={d.showTags} onCheckedChange={(showTags) => onDisplay({ showTags })}>
        정보 태그 (PixiJS 데코레이터)
      </Switch>
      {d.showTags && (
        <div className={s.sub}>
          <ToggleGroup
            label="정보 태그 모양"
            size="sm"
            value={d.tagLook}
            onValueChange={(tagLook) => onDisplay({ tagLook })}
            items={[
              ['badge', '배지'],
              ['outline', '외곽선 글자'],
            ]}
          />
          <Switch checked={d.declutter} onCheckedChange={(declutter) => onDisplay({ declutter })}>
            겹치는 태그 숨기기
          </Switch>
        </div>
      )}
      <Switch checked={d.showCard} onCheckedChange={(showCard) => onDisplay({ showCard })}>
        선택 카드 (HTML 데코레이터)
      </Switch>
      <Switch
        checked={d.showImageLabel}
        onCheckedChange={(showImageLabel) => onDisplay({ showImageLabel })}
      >
        이미지에 붙는 라벨 (HTML, 확대 시 커짐)
      </Switch>
    </Section>
  );
}
