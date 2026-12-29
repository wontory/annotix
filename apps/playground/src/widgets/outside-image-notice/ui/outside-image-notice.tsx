import type { Annotix } from '@annotix/pixi';

import { clipToImage } from '@/features/convert-shape';
import type { History } from '@/shared/lib';
import { Alert, Button, ButtonGrid } from '@/shared/ui';

export interface OutsideImageNoticeProps {
  engine: Annotix;
  history: History | undefined;
  ids: string[];
}

/** Warns about labels outside the image and offers to fix them. */
export function OutsideImageNotice({ engine, history, ids }: OutsideImageNoticeProps) {
  if (ids.length === 0) return null;
  return (
    <Alert
      tone="warning"
      title={
        <>
          Labels outside the image: <b>{ids.length.toLocaleString()}</b>
        </>
      }
    >
      <ButtonGrid>
        <Button
          tone="warning"
          onClick={() => {
            engine.setExclusiveState('selected', ids);
            engine.focus(ids.slice(0, 200));
          }}
        >
          Select and view
        </Button>
        <Button
          variant="solid"
          tone="warning"
          title="Cut at the image edge (deleted if fully outside; can be undone)"
          onClick={() => clipToImage(engine, history, ids)}
        >
          Clip all
        </Button>
      </ButtonGrid>
    </Alert>
  );
}
