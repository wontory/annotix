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

/** Moves and turns the view, sets up the minimap and saves the view as an image. */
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
    <Section title="View">
      <ButtonGrid>
        <Button tone="primary" onClick={() => engine?.focus(engine.getIdsWithState('selected'))}>
          Go to selection <Kbd>F</Kbd>
        </Button>
        {osd && (
          <>
            <Button
              onClick={() => {
                const viewport = viewer()?.viewport;
                viewport?.setRotation(viewport.getRotation() + 90);
              }}
            >
              Rotate 90°
            </Button>
            <Button
              onClick={() => {
                const viewport = viewer()?.viewport;
                viewport?.setFlip(!viewport.getFlip());
              }}
            >
              Flip
            </Button>
          </>
        )}
      </ButtonGrid>
      <Switch checked={minimap} onCheckedChange={onMinimap}>
        Minimap
      </Switch>
      {minimap && (
        <Switch checked={navLabels} onCheckedChange={onNavLabels}>
          Show labels on the minimap
        </Switch>
      )}
      <SnapshotButtons engine={engine} />
    </Section>
  );
}
