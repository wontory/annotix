import { Hint, Section, Slider, Switch, ToggleGroup } from '@/shared/ui';

export interface PredictionOptions {
  on: boolean;
  minScore: number;
  show: 'both' | 'truth' | 'predictions';
  fade: boolean;
}

/** Model output over the labels: `compareStyle` from @annotix/pixi does the drawing. */
export function PredictionPanel({
  options: o,
  count,
  onOptions,
}: {
  options: PredictionOptions;
  count: number;
  onOptions: (patch: Partial<PredictionOptions>) => void;
}) {
  return (
    <Section title="Compare predictions">
      <Switch checked={o.on} onCheckedChange={(on) => onOptions({ on })}>
        Overlay predictions (dashed)
      </Switch>
      {o.on && (
        <>
          <Slider
            label="Minimum score"
            min={0}
            max={1}
            step={0.01}
            value={o.minScore}
            format={(v) => v.toFixed(2)}
            onValueChange={(minScore) => onOptions({ minScore })}
          />
          <ToggleGroup
            label="Show"
            size="sm"
            value={o.show}
            onValueChange={(show) => onOptions({ show })}
            items={[
              ['both', 'Both'],
              ['truth', 'Truth'],
              ['predictions', 'Predictions'],
            ]}
          />
          <Switch checked={o.fade} onCheckedChange={(fade) => onOptions({ fade })}>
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
