import type { MaskData } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { useRef, useState } from 'react';

import { exportCoco, importCoco } from '@/features/coco-io';
import type { CocoFile } from '@/features/coco-io';
import type { History } from '@/shared/lib';
import { Button, ButtonGrid, Hint, Section } from '@/shared/ui';

/** COCO JSON round trip (see coco.ts): the format lives in the app, annotix just draws. */
export function DataPanel({
  engine,
  history,
  masks,
  fileName,
}: {
  engine: Annotix;
  history: History | undefined;
  masks: Map<string, MaskData>;
  fileName: string;
}) {
  const [note, setNote] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const save = () => {
    const t0 = performance.now();
    const { file, extras } = exportCoco(engine, masks, fileName);
    const blob = new Blob([JSON.stringify(file)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${fileName.replace(/\.[^.]+$/, '')}.coco.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setNote(
      `${file.annotations.length.toLocaleString()}개 내보냄 (${(blob.size / 1024 / 1024).toFixed(1)}MB, ${Math.round(performance.now() - t0)}ms)` +
        (extras
          ? ` · 회전 박스·타원·폴리라인 ${extras.toLocaleString()}개는 attributes에도 원형 보관`
          : ''),
    );
  };
  const load = async (f: File) => {
    try {
      const file: CocoFile = JSON.parse(await f.text());
      const r = importCoco(engine, history, masks, file);
      setNote(
        `${r.added.toLocaleString()}개 가져옴` +
          (r.skipped ? ` · ${r.skipped}개 건너뜀 (압축 RLE 등)` : '') +
          ' · Ctrl+Z로 취소',
      );
    } catch (e) {
      setNote(`가져오기 실패: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return (
    <Section title="데이터 (COCO JSON)">
      <ButtonGrid>
        <Button onClick={save}>내보내기</Button>
        <Button onClick={() => input.current?.click()}>가져오기 (추가)</Button>
      </ButtonGrid>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        aria-label="COCO 파일"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void load(f);
          e.target.value = '';
        }}
      />
      {note && <Hint>{note}</Hint>}
    </Section>
  );
}
