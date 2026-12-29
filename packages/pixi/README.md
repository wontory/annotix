# @annotix/pixi

High-performance PixiJS renderer for Annotix.

Part of [Annotix](https://github.com/wontory/annotix): fast annotation rendering for gigapixel and ordinary images (boxes, ellipses, polygons, polylines, keypoints and pixel masks) on PixiJS and OpenSeadragon.

```bash
pnpm add @annotix/core @annotix/pixi pixi.js
```

```ts
import { createAnnotix, createImageViewport } from '@annotix/pixi';

const viewport = await createImageViewport({ element, source: '/photo.jpg' });
const engine = await createAnnotix({ viewport });

engine.setAnnotations([
  { id: 'a', classId: 'cell', shape: { type: 'bbox', x: 10, y: 10, width: 80, height: 40 } },
]);
engine.setStyle((annotation, state) => ({
  stroke: 0x4c8dff,
  strokeWidth: state.selected ? 3 : 1.5,
}));
```

- `engine.on('pointerdown', ...)` reports pointer events in image px, and `engine.hitTest(point)` finds what is under them.
- Ready-made styles: `classStyle`, `compareStyle` (labels against predictions) and `ghostStyle` (another frame underneath).
- Masks: `engine.addMask(id, maskData, { color })` draws a `MaskData` and follows its changes.
- `engine.addDecorator(id, spec)` attaches PixiJS objects or HTML elements to annotations. `textLabel()` is a ready-made one.
- Custom shapes are registered with a `ShapeRenderer`.

Documentation, examples and the demo: https://github.com/wontory/annotix

MIT License
