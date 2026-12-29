# @annotix/core

Framework-agnostic core of Annotix: types, geometry, spatial index and tiled masks.

Part of [Annotix](https://github.com/wontory/annotix): fast annotation rendering for gigapixel and ordinary images (boxes, ellipses, polygons, polylines, keypoints and pixel masks) on PixiJS and OpenSeadragon.

```bash
pnpm add @annotix/core
```

```ts
import { MaskData, maskToPolygons, shapeArea } from '@annotix/core';

shapeArea({ type: 'ellipse', cx: 0, cy: 0, rx: 10, ry: 5 }); // px²

// A sparse mask: only the painted tiles take memory.
const mask = new MaskData({ width: 200_000, height: 200_000 });
const recorder = mask.record();
mask.paintStroke(100, 100, 400, 300, 25);
const patch = recorder.end(); // undo with mask.applyPatch(patch, 'undo')

maskToPolygons(mask); // [outer, ...holes][]
```

- Shape math: `shapeArea`, `shapeLength`, `shapeBounds`, `translateShape`, `clipShapeToRect`, `minAreaRect`, and `polygonUnion`, `polygonDifference`, `polygonIntersection`.
- Masks: `MaskData` paints strokes, circles and polygons, reads and writes regions and records patches for undo. `bitmapToPolygons` traces any bitmap, such as model output.
- `SpatialIndex` finds annotations by area, and stays fast with hundreds of thousands of them.
- `ViewportAdapter` is the interface to implement for another image viewer.

Documentation, examples and the demo: https://github.com/wontory/annotix

MIT License
