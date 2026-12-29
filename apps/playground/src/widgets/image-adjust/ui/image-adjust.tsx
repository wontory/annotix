import type { ImageFilter } from '@annotix/core';
import type { Annotix, GuideOptions } from '@annotix/pixi';
import { useEffect, useState } from 'react';

import { css } from '#styled-system/css/index.js';

import { Button, Section, Select, Slider, Switch, Toggle } from '@/shared/ui';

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

const GRIDS = [100, 250, 500, 1000, 5000].map((size) => [String(size), `${size} px`] as const);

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
  grid: css({ width: '[6rem]' }),
};

type FilterKey = 'brightness' | 'contrast' | 'saturation' | 'gamma';

export interface ImageAdjustProps {
  engine: Annotix | undefined;
  /** Whether to offer the gamma slider. */
  gamma: boolean;
}

/** Image display (brightness, contrast, …) and viewing guides. */
export function ImageAdjust({ engine, gamma }: ImageAdjustProps) {
  const [filter, setFilter] = useState(DEFAULT_FILTER);
  const [guides, setGuides] = useState({ pixel: true, grid: 0, cross: false });
  useEffect(() => {
    engine?.setImageFilter(filter);
  }, [engine, filter]);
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
      value={filter[key]}
      resetTo={1}
      format={(value) => value.toFixed(2)}
      onValueChange={(value) => setFilter((previous) => ({ ...previous, [key]: value }))}
    />
  );
  const changed = JSON.stringify(filter) !== JSON.stringify(DEFAULT_FILTER);
  return (
    <>
      <Section
        title="Image display"
        action={
          changed && (
            <Button
              variant="ghost"
              tone="primary"
              size="xs"
              onClick={() => setFilter(DEFAULT_FILTER)}
            >
              Reset
            </Button>
          )
        }
      >
        {slider('brightness', 'Brightness', 3)}
        {slider('contrast', 'Contrast', 3)}
        {slider('saturation', 'Saturation', 2)}
        {gamma && slider('gamma', 'Gamma', 3)}
        <div className={s.chips}>
          {(['r', 'g', 'b'] as const).map((channel) => (
            <Toggle
              key={channel}
              aria-label={`${channel.toUpperCase()} channel`}
              pressed={filter.channels[channel]}
              onPressedChange={(on) =>
                setFilter({ ...filter, channels: { ...filter.channels, [channel]: on } })
              }
            >
              {channel.toUpperCase()}
            </Toggle>
          ))}
          <Toggle
            pressed={filter.invert}
            onPressedChange={(invert) => setFilter({ ...filter, invert })}
          >
            Invert
          </Toggle>
        </div>
      </Section>
      <Section title="Guides">
        <Switch checked={guides.pixel} onCheckedChange={(pixel) => setGuides({ ...guides, pixel })}>
          Pixel grid (from 8× zoom)
        </Switch>
        <Switch checked={guides.cross} onCheckedChange={(cross) => setGuides({ ...guides, cross })}>
          Crosshair
        </Switch>
        <div className={s.row}>
          <Switch
            checked={guides.grid > 0}
            onCheckedChange={(on) => setGuides({ ...guides, grid: on ? 500 : 0 })}
          >
            Grid lines
          </Switch>
          {guides.grid > 0 && (
            <Select
              className={s.grid}
              label="Grid spacing"
              value={String(guides.grid)}
              onValueChange={(value) => setGuides({ ...guides, grid: Number(value) })}
              items={GRIDS}
            />
          )}
        </div>
      </Section>
    </>
  );
}
