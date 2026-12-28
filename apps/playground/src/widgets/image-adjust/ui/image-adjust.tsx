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

const GRIDS = [100, 250, 500, 1000, 5000].map((v) => [String(v), `${v}px`] as const);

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
        title="Image display"
        action={
          changed && (
            <Button variant="ghost" tone="primary" onClick={() => setF(DEFAULT_FILTER)}>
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
          {(['r', 'g', 'b'] as const).map((c) => (
            <Toggle
              key={c}
              aria-label={`${c.toUpperCase()} channel`}
              pressed={f.channels[c]}
              onPressedChange={(on) => setF({ ...f, channels: { ...f.channels, [c]: on } })}
            >
              {c.toUpperCase()}
            </Toggle>
          ))}
          <Toggle pressed={f.invert} onPressedChange={(invert) => setF({ ...f, invert })}>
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
              onValueChange={(v) => setGuides({ ...guides, grid: Number(v) })}
              items={GRIDS}
            />
          )}
        </div>
      </Section>
    </>
  );
}
