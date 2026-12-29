import { Hint, Section, Slider, Switch, ToggleGroup } from '@/shared/ui';

export interface PredictionOptions {
  on: boolean;
  minScore: number;
  show: 'both' | 'truth' | 'predictions';
  fade: boolean;
}

export interface PredictionPanelProps {
  options: PredictionOptions;
  count: number;
  onOptions: (patch: Partial<PredictionOptions>) => void;
}

/** Model output over the labels: `compareStyle` from @annotix/pixi does the drawing. */
export function PredictionPanel({ options, count, onOptions }: PredictionPanelProps) {
  return (
    <Section title="Compare predictions">
      <Switch checked={options.on} onCheckedChange={(on) => onOptions({ on })}>
        Overlay predictions (dashed)
      </Switch>
      {options.on && (
        <>
          <Slider
            label="Minimum score"
            min={0}
            max={1}
            step={0.01}
            value={options.minScore}
            format={(value) => value.toFixed(2)}
            onValueChange={(minScore) => onOptions({ minScore })}
          />
          <ToggleGroup
            label="Show"
            size="sm"
            value={options.show}
            onValueChange={(show) => onOptions({ show })}
            items={[
              ['both', 'Both'],
              ['truth', 'Truth'],
              ['predictions', 'Predictions'],
            ]}
          />
          <Switch checked={options.fade} onCheckedChange={(fade) => onOptions({ fade })}>
            Fade by score
          </Switch>
          <Hint>
            {count.toLocaleString()} predictions. Fake model output, copied from the current labels
            with small offsets, so it cannot be edited.
          </Hint>
        </>
      )}
    </Section>
  );
}
