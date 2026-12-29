# @annotix/react

React bindings for Annotix.

Part of [Annotix](https://github.com/wontory/annotix): fast annotation rendering for gigapixel and ordinary images (boxes, ellipses, polygons, polylines, keypoints and pixel masks) on PixiJS and OpenSeadragon.

```bash
pnpm add @annotix/core @annotix/pixi @annotix/osd @annotix/react pixi.js openseadragon
```

```tsx
import type { Annotation } from '@annotix/core';
import { createOsdViewport } from '@annotix/osd';
import { AnnotixView, useAnnotix, useAnnotixEvent } from '@annotix/react';
import OpenSeadragon from 'openseadragon';

function Viewer({ annotations }: { annotations: readonly Annotation[] }) {
  return (
    <AnnotixView
      createViewport={(element) =>
        createOsdViewport(OpenSeadragon({ element, tileSources: '/slide.dzi' }))
      }
      annotations={annotations}
    >
      <SelectTool />
    </AnnotixView>
  );
}

function SelectTool() {
  const engine = useAnnotix();
  useAnnotixEvent(engine, 'pointerdown', (event) => {
    const [hit] = engine.hitTest(event.image);
    engine.setExclusiveState('selected', hit ? [hit.id] : []);
  });
  return null;
}
```

- `annotations` is compared by object identity per id, so keep unchanged annotations as the same objects.
- Components inside `<AnnotixView>` get the engine from `useAnnotix()`.
- `createImageViewport` from `@annotix/pixi` shows ordinary images, without OpenSeadragon.

Components and hooks: `AnnotixView`, `AnnotixMinimap`, `useAnnotix`, `useAnnotixEvent`, `useAnnotixSelection`.

Documentation, examples and the demo: https://github.com/wontory/annotix

MIT License
