import type { Annotix } from '@annotix/pixi';
import { useEffect, useState } from 'react';

/** Ids of labels sticking out of the image, recomputed (debounced) after edits. */
export function useOutsideImage(engine: Annotix | undefined): string[] {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    if (!engine) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const { width, height } = engine.viewport.imageSize;
    const scan = () => {
      const out: string[] = [];
      engine.forEach((annotation, bounds) => {
        if (annotation.shape.type === 'mask') return;
        if (
          bounds.x < -1e-6 ||
          bounds.y < -1e-6 ||
          bounds.x + bounds.width > width + 1e-6 ||
          bounds.y + bounds.height > height + 1e-6
        )
          out.push(annotation.id);
      });
      setIds((previous) =>
        previous.length === out.length && previous.every((id, i) => id === out[i]) ? previous : out,
      );
    };
    scan();
    const off = engine.on('change', () => {
      clearTimeout(timer);
      timer = setTimeout(scan, 250);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [engine]);
  return ids;
}
