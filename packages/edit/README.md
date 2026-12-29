# @annotix/edit

Optional transform handles for Annotix: resize, rotate, move and vertex editing.

Part of [Annotix](https://github.com/wontory/annotix): fast annotation rendering for gigapixel and ordinary images (boxes, ellipses, polygons, polylines, keypoints and pixel masks) on PixiJS and OpenSeadragon.

```bash
pnpm add @annotix/core @annotix/pixi @annotix/edit pixi.js
```

```ts
import { createEditor } from '@annotix/edit';

const editor = createEditor(engine, {
  onChange: ({ phase, before, after }) => {
    if (phase === 'end') save(before, after);
  },
});
editor.attach(annotationId); // show the handles
editor.attach(undefined); // hide them
```

- Handles for boxes, ellipses, polygons, polylines and keypoints. Masks can be moved.
- `editable` blocks edits to some annotations, `snap` adjusts dragged points, and `constrain` adjusts or rejects a whole edit. `keepInside(rect)` is a ready-made constraint.
- `editor.nudge(dx, dy)` moves the shape from the keyboard, and `editor.cancel()` ends a drag without changing anything.
- Custom shapes get handles through an `EditRule`.

Documentation, examples and the demo: https://github.com/wontory/annotix

MIT License
