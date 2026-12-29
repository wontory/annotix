import type { MaskData } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { useRef, useState } from 'react';

import { exportCoco, importCoco } from '@/features/coco-io';
import type { CocoFile } from '@/features/coco-io';
import type { History } from '@/shared/lib';
import { Button, ButtonGrid, Hint, Section } from '@/shared/ui';

export interface DataPanelProps {
  engine: Annotix;
  history: History | undefined;
  masks: Map<string, MaskData>;
  fileName: string;
}

/** COCO JSON round trip (see coco.ts): the format lives in the app, Annotix just draws. */
export function DataPanel({ engine, history, masks, fileName }: DataPanelProps) {
  const [note, setNote] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const save = () => {
    const t0 = performance.now();
    const { file, extras } = exportCoco(engine, masks, fileName);
    const blob = new Blob([JSON.stringify(file)], { type: 'application/json' });
    const element = document.createElement('a');
    element.href = URL.createObjectURL(blob);
    element.download = `${fileName.replace(/\.[^.]+$/, '')}.coco.json`;
    element.click();
    setTimeout(() => URL.revokeObjectURL(element.href), 1000);
    setNote(
      `Exported ${file.annotations.length.toLocaleString()} (${(blob.size / 1024 / 1024).toFixed(1)} MB, ${Math.round(performance.now() - t0)} ms)` +
        (extras
          ? ` · ${extras.toLocaleString()} rotated boxes, ellipses and polylines also kept as is in attributes`
          : ''),
    );
  };
  const load = async (upload: File) => {
    try {
      const file: CocoFile = JSON.parse(await upload.text());
      const result = importCoco(engine, history, masks, file);
      setNote(
        `Imported ${result.added.toLocaleString()}` +
          (result.skipped ? ` · ${result.skipped} skipped (compressed RLE etc.)` : '') +
          ' · Ctrl+Z to undo',
      );
    } catch (error) {
      setNote(`Import failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  return (
    <Section title="Data (COCO JSON)">
      <ButtonGrid>
        <Button variant="solid" tone="primary" onClick={save}>
          Export
        </Button>
        <Button onClick={() => input.current?.click()}>Import (add)</Button>
      </ButtonGrid>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        aria-label="COCO file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void load(file);
          event.target.value = '';
        }}
      />
      {note && <Hint>{note}</Hint>}
    </Section>
  );
}
