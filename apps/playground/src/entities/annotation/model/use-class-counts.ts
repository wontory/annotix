import type { Annotix } from '@annotix/pixi';
import { useEffect, useState } from 'react';

import { isPrediction } from './prediction';

/** Annotations per class (predictions not included), recounted shortly after edits settle (not on every drag frame). */
export function useClassCounts(engine: Annotix | undefined): Map<string, number> {
  const [counts, setCounts] = useState(() => new Map<string, number>());
  useEffect(() => {
    if (!engine) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const recount = () => {
      const m = new Map<string, number>();
      engine.forEach((annotation) => {
        if (!isPrediction(annotation))
          m.set(annotation.classId ?? '', (m.get(annotation.classId ?? '') ?? 0) + 1);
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
