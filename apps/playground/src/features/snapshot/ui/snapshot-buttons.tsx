import type { Annotix } from '@annotix/pixi';
import { useEffect, useState } from 'react';

import { Button, ButtonGrid, Hint, Switch } from '@/shared/ui';

/** Save or copy what's on screen, via `engine.snapshot()`. */
export function SnapshotButtons({ engine }: { engine: Annotix | undefined }) {
  const [note, setNote] = useState('');
  const [withLabels, setWithLabels] = useState(true);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(''), 2000);
    return () => clearTimeout(t);
  }, [note]);
  if (!engine) return null;
  const png = () =>
    new Promise<Blob>((resolve, reject) =>
      engine
        .snapshot({ annotations: withLabels })
        .toBlob((blob) => (blob ? resolve(blob) : reject(new Error('empty'))), 'image/png'),
    );
  const save = async () => {
    try {
      const url = URL.createObjectURL(await png());
      const element = document.createElement('a');
      element.href = url;
      element.download = `annotix-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
      element.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNote('저장했습니다');
    } catch {
      setNote('저장하지 못했습니다 (이미지 서버 CORS?)');
    }
  };
  const copy = async () => {
    try {
      // Pass the promise so the copy stays inside the click's user activation.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]);
      setNote('클립보드에 복사했습니다');
    } catch {
      setNote('복사하지 못했습니다 (브라우저 권한/CORS)');
    }
  };
  return (
    <>
      <ButtonGrid>
        <Button onClick={save}>화면 저장</Button>
        <Button onClick={copy}>화면 복사</Button>
      </ButtonGrid>
      <Switch checked={withLabels} onCheckedChange={setWithLabels}>
        레이블 포함
      </Switch>
      {note && <Hint>{note}</Hint>}
    </>
  );
}
