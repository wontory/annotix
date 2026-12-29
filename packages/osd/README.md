# @annotix/osd

OpenSeadragon viewport adapter for Annotix.

Part of [Annotix](https://github.com/wontory/annotix): fast annotation rendering for gigapixel and ordinary images (boxes, ellipses, polygons, polylines, keypoints and pixel masks) on PixiJS and OpenSeadragon.

```bash
pnpm add @annotix/core @annotix/pixi @annotix/osd pixi.js openseadragon
```

```ts
import { createOsdViewport } from '@annotix/osd';
import { createAnnotix } from '@annotix/pixi';
import OpenSeadragon from 'openseadragon';

const viewer = OpenSeadragon({ element, tileSources: '/slide.dzi' });
const engine = await createAnnotix({ viewport: await createOsdViewport(viewer) });
```

- Annotations are drawn in the same frame as the image, so they never lag behind while panning or zooming.
- Rotated and flipped viewers are supported.
- `createOsdViewport(viewer, { itemIndex })` picks the image the annotations belong to when the viewer shows several.
- The viewer stays yours: destroy it yourself after the engine.

Documentation, examples and the demo: https://github.com/wontory/annotix

MIT License
