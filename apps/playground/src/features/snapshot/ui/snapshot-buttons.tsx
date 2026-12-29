import type { Annotix } from '@annotix/pixi';
import { useEffect, useState } from 'react';

import { Button, ButtonGrid, Hint, Switch } from '@/shared/ui';

export interface SnapshotButtonsProps {
  engine: Annotix | undefined;
}

/** Saves or copies the current view as a PNG, through `engine.snapshot()`. */
export function SnapshotButtons({ engine }: SnapshotButtonsProps) {
  const [note, setNote] = useState('');
  const [withLabels, setWithLabels] = useState(true);
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(''), 2000);
    return () => clearTimeout(timer);
  }, [note]);
  if (!engine) return null;
  const png = () =>
    new Promise<Blob>((resolve, reject) =>
      engine
        .snapshot({ annotations: withLabels })
        .toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('The snapshot is empty.'))),
          'image/png',
        ),
    );
  const save = async () => {
    try {
      const url = URL.createObjectURL(await png());
      const element = document.createElement('a');
      element.href = url;
      element.download = `annotix-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
      element.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNote('Saved');
    } catch {
      setNote('Could not save (image server CORS?)');
    }
  };
  const copy = async () => {
    try {
      // Pass the promise so the copy stays inside the click's user activation.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]);
      setNote('Copied to the clipboard');
    } catch {
      setNote('Could not copy (browser permission or CORS)');
    }
  };
  return (
    <>
      <ButtonGrid>
        <Button tone="primary" onClick={save}>
          Save view
        </Button>
        <Button onClick={copy}>Copy view</Button>
      </ButtonGrid>
      <Switch checked={withLabels} onCheckedChange={setWithLabels}>
        Include labels
      </Switch>
      {note && <Hint>{note}</Hint>}
    </>
  );
}
