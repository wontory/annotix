import type { Annotix } from '@annotix/pixi';

import { clipToImage } from '@/features/convert-shape';
import type { History } from '@/shared/lib';
import { Alert, Button, ButtonGrid } from '@/shared/ui';

/** Warns about labels outside the image and offers to fix them. */
export function OutsideImageNotice({
  engine,
  history,
  ids,
}: {
  engine: Annotix;
  history: History | undefined;
  ids: string[];
}) {
  if (!ids.length) return null;
  return (
    <Alert
      tone="warning"
      title={
        <>
          이미지 밖으로 나간 레이블 <b>{ids.length.toLocaleString()}개</b>
        </>
      }
    >
      <ButtonGrid>
        <Button
          onClick={() => {
            engine.setExclusiveState('selected', ids);
            engine.focus(ids.slice(0, 200));
          }}
        >
          선택해서 보기
        </Button>
        <Button
          title="이미지 경계에서 잘라냅니다 (완전히 밖이면 삭제, 실행 취소 가능)"
          onClick={() => clipToImage(engine, history, ids)}
        >
          모두 자르기
        </Button>
      </ButtonGrid>
    </Alert>
  );
}
