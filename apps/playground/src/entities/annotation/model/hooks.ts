import type { Annotix } from '@annotix/pixi';
import { useEffect, useState } from 'react';

import { isPrediction } from './prediction';

/** Annotations per class (predictions not included), recounted shortly after edits settle (not on every drag frame). */
export function useClassCounts(engine: Annotix | null): Map<string, number> {
  const [counts, setCounts] = useState(() => new Map<string, number>());
  useEffect(() => {
    if (!engine) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const recount = () => {
      const m = new Map<string, number>();
      engine.forEach((a) => {
        if (!isPrediction(a)) m.set(a.classId ?? '', (m.get(a.classId ?? '') ?? 0) + 1);
      });
      setCounts(m);
    };
    recount();
    const off = engine.on('change', () => {
      clearTimeout(timer);
      timer = setTimeout(recount, 250);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [engine]);
  return counts;
}

/** Ids of labels sticking out of the image, recomputed (debounced) after edits. */
export function useOutsideImage(engine: Annotix | null): string[] {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    if (!engine) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const { width, height } = engine.viewport.imageSize;
    const scan = () => {
      const out: string[] = [];
      engine.forEach((a, b) => {
        if (a.shape.type === 'mask') return;
        if (
          b.x < -1e-6 ||
          b.y < -1e-6 ||
          b.x + b.width > width + 1e-6 ||
          b.y + b.height > height + 1e-6
        )
          out.push(a.id);
      });
      setIds((prev) =>
        prev.length === out.length && prev.every((x, i) => x === out[i]) ? prev : out,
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
