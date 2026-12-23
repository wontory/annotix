import { shapeToRings } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { Graphics } from 'pixi.js';

const live = new WeakMap<Annotix, { g: Graphics; raf: number }>();

/**
 * Briefly outline every on-screen label of a class (after picking it with a number key), so
 * you see what you're about to label next to. Drawn once into the overlay layer in image px,
 * so it follows pans and zooms for free, then faded out. At most `max` labels, largest first.
 */
export function flashClass(engine: Annotix, classId: string, color: number, max = 3000): void {
  const prev = live.get(engine);
  if (prev) {
    cancelAnimationFrame(prev.raf);
    prev.g.destroy();
  }
  const hits = engine
    .query(engine.getVisibleBounds())
    .filter((a) => a.classId === classId && engine.isVisible(a.id));
  if (!hits.length) return;
  if (hits.length > max) {
    const area = (id: string) => {
      const b = engine.getBounds(id);
      return b ? b.width * b.height : 0;
    };
    hits.sort((p, q) => area(q.id) - area(p.id)).length = max;
  }
  const g = new Graphics();
  const px = engine.pixelSize;
  const trace = () => {
    for (const a of hits) {
      const rings = shapeToRings(a.shape);
      if (rings) for (const r of rings) g.poly(r, true);
      else if (a.shape.type === 'polyline') g.poly(a.shape.points as number[], false);
      else {
        const b = engine.getBounds(a.id);
        if (b) g.rect(b.x, b.y, b.width, b.height);
      }
    }
  };
  // A dark halo under a bright line reads on any image (each stroke needs its own path).
  trace();
  g.stroke({ color: 0x000000, width: 5 * px, alpha: 0.5 });
  trace();
  g.stroke({ color, width: 2.5 * px });
  engine.layers.overlay.addChild(g);
  const t0 = performance.now();
  const entry = { g, raf: 0 };
  const tick = () => {
    const t = (performance.now() - t0) / 1000;
    // Hold, then fade: fully visible for 0.4 s, gone at 1 s.
    g.alpha = t < 0.4 ? 1 : Math.max(0, 1 - (t - 0.4) / 0.6);
    engine.requestRender();
    if (g.alpha > 0) entry.raf = requestAnimationFrame(tick);
    else {
      g.destroy();
      live.delete(engine);
    }
  };
  entry.raf = requestAnimationFrame(tick);
  live.set(engine, entry);
}
