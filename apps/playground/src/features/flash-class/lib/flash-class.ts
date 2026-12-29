import { isShapeType, shapeToRings } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { Graphics } from 'pixi.js';

const live = new WeakMap<Annotix, { graphics: Graphics; raf: number }>();

/**
 * Briefly outlines every on-screen label of a class (after picking it with a number key), to show
 * what the next label will sit beside. Drawn once into the overlay layer in image px, so it
 * follows pans and zooms for free, then faded out. At most `max` labels, largest first.
 */
export function flashClass(engine: Annotix, classId: string, color: number, max = 3000): void {
  const previous = live.get(engine);
  if (previous) {
    cancelAnimationFrame(previous.raf);
    previous.graphics.destroy();
  }
  const hits = engine
    .query(engine.getVisibleBounds())
    .filter((annotation) => annotation.classId === classId && engine.isVisible(annotation.id));
  if (hits.length === 0) return;
  if (hits.length > max) {
    const area = (id: string) => {
      const bounds = engine.getBounds(id);
      return bounds ? bounds.width * bounds.height : 0;
    };
    hits.sort((a, b) => area(b.id) - area(a.id)).length = max;
  }
  const graphics = new Graphics();
  const px = engine.pixelSize;
  const trace = () => {
    for (const annotation of hits) {
      const rings = shapeToRings(annotation.shape);
      if (rings) for (const ring of rings) graphics.poly(ring, true);
      else if (isShapeType(annotation.shape, 'polyline'))
        graphics.poly(annotation.shape.points.slice(), false);
      else {
        const bounds = engine.getBounds(annotation.id);
        if (bounds) graphics.rect(bounds.x, bounds.y, bounds.width, bounds.height);
      }
    }
  };
  // A dark halo under a bright line reads on any image (each stroke needs its own path).
  trace();
  graphics.stroke({ color: 0x000000, width: 5 * px, alpha: 0.5 });
  trace();
  graphics.stroke({ color, width: 2.5 * px });
  engine.layers.overlay.addChild(graphics);
  const t0 = performance.now();
  const entry = { graphics, raf: 0 };
  const tick = () => {
    const elapsed = (performance.now() - t0) / 1000;
    // Hold, then fade: fully visible for 0.4 s, gone at 1 s.
    graphics.alpha = elapsed < 0.4 ? 1 : Math.max(0, 1 - (elapsed - 0.4) / 0.6);
    engine.requestRender();
    if (graphics.alpha > 0) entry.raf = requestAnimationFrame(tick);
    else {
      graphics.destroy();
      live.delete(engine);
    }
  };
  entry.raf = requestAnimationFrame(tick);
  live.set(engine, entry);
}
