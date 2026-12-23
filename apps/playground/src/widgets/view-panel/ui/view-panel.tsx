import type { Annotix } from '@annotix/pixi';
import type OpenSeadragon from 'openseadragon';

import { SnapshotButtons } from '@/features/snapshot';
import { Button, ButtonGrid, Kbd, Section, Switch } from '@/shared/ui';

export interface ViewPanelProps {
  engine: Annotix | undefined;
  /** The OpenSeadragon viewer, for rotation and flip; undefined for plain images. */
  viewer: () => OpenSeadragon.Viewer | undefined;
  minimap: boolean;
  onMinimap: (on: boolean) => void;
  navLabels: boolean;
  onNavLabels: (on: boolean) => void;
}

export function ViewPanel({
  engine,
  viewer,
  minimap,
  onMinimap,
  navLabels,
  onNavLabels,
}: ViewPanelProps) {
  const osd = viewer();
  return (
    <Section title="보기">
      <ButtonGrid>
        <Button onClick={() => engine?.focus(engine.getIdsWithState('selected'))}>
          선택으로 이동 <Kbd>F</Kbd>
        </Button>
        {osd && (
          <>
            <Button
              onClick={() => {
                const viewport = viewer()?.viewport;
                viewport?.setRotation(viewport.getRotation() + 90);
              }}
            >
              90° 회전
            </Button>
            <Button
              onClick={() => {
                const viewport = viewer()?.viewport;
                viewport?.setFlip(!viewport.getFlip());
              }}
            >
              좌우 반전
            </Button>
          </>
        )}
      </ButtonGrid>
      <Switch checked={minimap} onCheckedChange={onMinimap}>
        미니맵
      </Switch>
      {minimap && (
        <Switch checked={navLabels} onCheckedChange={onNavLabels}>
          미니맵에 레이블 위치 표시
        </Switch>
      )}
      <SnapshotButtons engine={engine} />
    </Section>
  );
}
