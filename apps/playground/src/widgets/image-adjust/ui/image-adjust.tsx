import type { ImageFilter } from '@annotix/core';
import type { Annotix, GuideOptions } from '@annotix/pixi';
import { useEffect, useState } from 'react';

import { css } from '#styled-system/css/index.js';

import { Button, NativeSelect, Section, Slider, Switch, Toggle } from '@/shared/ui';

const DEFAULT_FILTER: Required<Omit<ImageFilter, 'channels'>> & {
  channels: { r: boolean; g: boolean; b: boolean };
} = {
  brightness: 1,
  contrast: 1,
  saturation: 1,
  gamma: 1,
  invert: false,
  channels: { r: true, g: true, b: true },
};

const s = {
  chips: css({
    display: 'grid',
    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    gap: 'padding.compact',
  }),
  row: css({
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 'gap.related',
  }),
  grid: css({ width: '[5.5rem]' }),
};

type FilterKey = 'brightness' | 'contrast' | 'saturation' | 'gamma';

/** Image display (brightness, contrast, …) and viewing guides. */
export function ImageAdjust({ engine, gamma }: { engine: Annotix | undefined; gamma: boolean }) {
  const [f, setF] = useState(DEFAULT_FILTER);
  const [guides, setGuides] = useState({ pixel: true, grid: 0, cross: false });
  useEffect(() => {
    engine?.setImageFilter(f);
  }, [engine, f]);
  useEffect(() => {
    const options: GuideOptions = {
      pixelGrid: guides.pixel,
      grid: guides.grid ? { spacing: guides.grid, color: 0xffffff } : false,
      crosshair: guides.cross,
    };
    engine?.setGuides(options);
  }, [engine, guides]);
  const slider = (key: FilterKey, label: string, max: number) => (
    <Slider
      label={label}
      min={0}
      max={max}
      step={0.01}
      value={f[key]}
      resetTo={1}
      format={(v) => v.toFixed(2)}
      onValueChange={(v) => setF((prev) => ({ ...prev, [key]: v }))}
    />
  );
  const changed = JSON.stringify(f) !== JSON.stringify(DEFAULT_FILTER);
  return (
    <>
      <Section
        title="이미지 표시"
        action={
          changed && (
            <Button variant="ghost" tone="primary" onClick={() => setF(DEFAULT_FILTER)}>
              초기화
            </Button>
          )
        }
      >
        {slider('brightness', '밝기', 3)}
        {slider('contrast', '대비', 3)}
        {slider('saturation', '채도', 2)}
        {gamma && slider('gamma', '감마', 3)}
        <div className={s.chips}>
          {(['r', 'g', 'b'] as const).map((c) => (
            <Toggle
              key={c}
              aria-label={`${c.toUpperCase()} 채널`}
              pressed={f.channels[c]}
              onPressedChange={(on) => setF({ ...f, channels: { ...f.channels, [c]: on } })}
            >
              {c.toUpperCase()}
            </Toggle>
          ))}
          <Toggle pressed={f.invert} onPressedChange={(invert) => setF({ ...f, invert })}>
            반전
          </Toggle>
        </div>
      </Section>
      <Section title="가이드">
        <Switch checked={guides.pixel} onCheckedChange={(pixel) => setGuides({ ...guides, pixel })}>
          픽셀 격자 (8배 이상 확대 시)
        </Switch>
        <Switch checked={guides.cross} onCheckedChange={(cross) => setGuides({ ...guides, cross })}>
          십자 커서
        </Switch>
        <div className={s.row}>
          <Switch
            checked={guides.grid > 0}
            onCheckedChange={(on) => setGuides({ ...guides, grid: on ? 500 : 0 })}
          >
            격자선
          </Switch>
          {guides.grid > 0 && (
            <NativeSelect
              size="sm"
              className={s.grid}
              aria-label="격자 간격"
              value={guides.grid}
              onChange={(e) => setGuides({ ...guides, grid: Number(e.target.value) })}
            >
              {[100, 250, 500, 1000, 5000].map((v) => (
                <option key={v} value={v}>
                  {v}px
                </option>
              ))}
            </NativeSelect>
          )}
        </div>
      </Section>
    </>
  );
}
