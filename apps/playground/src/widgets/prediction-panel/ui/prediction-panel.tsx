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
    <Section title="예측 결과 비교">
      <Switch checked={o.on} onCheckedChange={(on) => onOptions({ on })}>
        예측 결과 겹쳐 보기 (점선)
      </Switch>
      {o.on && (
        <>
          <Slider
            label="최소 점수"
            min={0}
            max={1}
            step={0.01}
            value={o.minScore}
            format={(v) => v.toFixed(2)}
            onValueChange={(minScore) => onOptions({ minScore })}
          />
          <ToggleGroup
            label="표시"
            size="sm"
            value={o.show}
            onValueChange={(show) => onOptions({ show })}
            items={[
              ['both', '둘 다'],
              ['truth', '정답만'],
              ['predictions', '예측만'],
            ]}
          />
          <Switch checked={o.fade} onCheckedChange={(fade) => onOptions({ fade })}>
            점수만큼 흐리게
          </Switch>
          <Hint>
            {count.toLocaleString()}개. 지금 레이블을 조금씩 어긋나게 복사한 가짜 모델 출력이라
            편집되지 않습니다.
          </Hint>
        </>
      )}
    </Section>
  );
}
