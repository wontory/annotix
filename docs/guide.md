# Annotix guide

The full API by topic, beyond the [quick start](../README.md#quick-start). For how it works inside, see [Architecture](architecture.md).

- [Creating an engine](#creating-an-engine)
- [Viewports and moving the view](#viewports-and-moving-the-view)
- [Style presets: ground truth vs. predictions, onion skin](#style-presets-ground-truth-vs-predictions-onion-skin)
- [Masks as objects](#masks-as-objects)
- [Mask memory](#mask-memory)
- [Extending](#extending)
- [Decorators: attach anything to annotations](#decorators-attach-anything-to-annotations)
- [Edit handles (`@annotix/edit`)](#edit-handles-annotixedit)
- [Events](#events)
- [View: image adjustments, guides, stacking order](#view-image-adjustments-guides-stacking-order)
- [Minimap](#minimap)
- [Screenshots](#screenshots)
- [Shape math (`@annotix/core`)](#shape-math-annotixcore)
- [Other extension points](#other-extension-points)
- [React](#react)
- [Errors](#errors)
- [Limitations](#limitations)

## Creating an engine

```ts
import { createAnnotix, createImageViewport } from '@annotix/pixi';

const engine = await createAnnotix({
  viewport: await createImageViewport({ element, source: '/photo.jpg' }), // or createOsdViewport
  style: (annotation, state) => ({
    stroke: colorOf(annotation.classId),
    strokeWidth: state.selected ? 3 : 1.5,
  }),
  shapes: { arrow: arrowRenderer }, // your own shape types
  hitTolerance: 4, // screen px around a shape that still counts as a hit
  chunkSize: 2048, // image px per chunk edge
  rebuildBudget: 60_000, // vertices rebuilt per frame
  maskTexelBudget: 4_194_304, // mask texels uploaded per frame
  activeMs: 400, // how long an edited annotation stays outside its chunk
  pixi: { preference: 'webgl' }, // passed to PixiJS
});

engine.destroy(); // also destroys the viewport
```

Only `viewport` is required. The numbers above are the defaults.

## Viewports and moving the view

For ordinary images use `createImageViewport({ element, source: url })`.

Moving the view: `engine.focus(ids)` (zoom to annotations), `engine.reveal(ids)` (keep the zoom, move only if off screen; for stepping through annotations with the keyboard), `engine.panTo(point)`, `engine.fitBounds(rect)`.

## Style presets: ground truth vs. predictions, onion skin

These are just style functions, so the common ones come ready-made (`@annotix/pixi`). They are all plain `StyleFunction`s and can wrap each other.

```ts
import { classStyle, compareStyle, ghostStyle } from '@annotix/pixi';

// Class colors, hidden classes, hover and selection look
const base = classStyle({ colors: { cell: 0x4c8dff, vessel: 0x33c48d }, hidden: ['artifact'] });

// Ground truth vs. model output: predictions dashed and unfilled, low scores hidden
engine.setStyle(
  compareStyle({
    base,
    isPrediction: (annotation) => (annotation.data as Meta).source === 'model',
    score: (annotation) => (annotation.data as Meta).score,
    minScore: 0.5, // when the slider moves, call setStyle again with the new value
    fadeByScore: true, // fade by confidence
    show: 'both', // 'truth' | 'predictions'
  }),
);

// Onion skin: add the other frame's annotations under their own ids and set a state flag
engine.add(previousFrame.map((annotation) => ({ ...annotation, id: `previous:${annotation.id}` })));
engine.setState(ids, { ghost: true });
engine.setStyle(ghostStyle(base, { alpha: 0.35 })); // faint and dashed
engine.hitTest(point, { filter: (annotation) => !engine.getState(annotation.id).ghost }); // keep them out of selection
```

Dashes are available to any style function as `style.dash` (`[on px, off px]`, in screen px). Chunks containing dashes are rebuilt when the zoom changes, so give them only to the shapes that need them. Custom shapes can draw the same dashes with `drawPath(graphics, points, closed, style, ctx)` (Graphics) and `MeshBuilder.strokeDashed`.

## Masks as objects

A `{ type: 'mask', maskId }` shape turns a mask into an annotation. Selection, hover, hit testing and decorators work as usual, and painting updates its bounds by recomputing only the tiles that changed.

```ts
import { MaskData } from '@annotix/core';

const mask = new MaskData(imageSize);
engine.addMask('m1', mask, { color: 0xff5c5c, alpha: 0.45 });
engine.add({ id: 'm1', classId: 'tumor', shape: { type: 'mask', maskId: 'm1' } });
mask.paintStroke(x0, y0, x1, y1, radius); // the annotation's bounds and hit area follow
```

- A selected or hovered mask annotation is drawn stronger, with its bounds outlined.
- Removing or hiding the annotation hides the mask pixels too; adding it back (undo) restores them. The pixel data is untouched.
- One mask per class (semantic) and one per object (instance) can be mixed. Masks without an annotation are always shown.
- `mask.getBounds()` gives the extent of the painted pixels (cached per tile).
- `shape.offset: [dx, dy]` draws and hit-tests the mask shifted without touching the data. `@annotix/edit` drags masks this way (free previews); apply it to the pixels on drop with `mask.translate(dx, dy)`. `translate` works tile by tile, so uniform areas stay uniform, and it can be undone with `record()`.

## Mask memory

| Tile state | Memory |
| --- | --- |
| Never painted | 0 |
| Uniform (all one value) | One value |
| Idle | RLE-compressed (usually tens of bytes to a few KB) |
| Recently read or being painted | 256 KB raw; above `maxRawBytes` in total (64 MB by default) the oldest are compressed |

- Values are 0–255, so model probability maps (soft masks) fit as they are.
- Large polygon fills set fully covered tiles to a single value without touching their pixels.
- Undo records (`MaskPatch`) are stored compressed too: painting a large area costs tens of KB.
- `mask.getValue(x, y)`, `mask.memory()`, `mask.encodeTile()` / `setEncodedTile()` (for saving and loading), `engine.hitTestMasks(point)`.

## Extending

```ts
import { packColor } from '@annotix/pixi';

interface CrossShape {
  type: 'cross';
  x: number;
  y: number;
  radius: number;
}

engine.registerShape<CrossShape>('cross', {
  bounds: (shape) => ({
    x: shape.x - shape.radius,
    y: shape.y - shape.radius,
    width: shape.radius * 2,
    height: shape.radius * 2,
  }),
  hitTest: (shape, x, y, tolerance) =>
    Math.hypot(x - shape.x, y - shape.y) <= shape.radius + tolerance,
  draw: (graphics, shape, style, ctx) => {
    graphics
      .moveTo(shape.x - shape.radius, shape.y)
      .lineTo(shape.x + shape.radius, shape.y)
      .moveTo(shape.x, shape.y - shape.radius)
      .lineTo(shape.x, shape.y + shape.radius);
    graphics.stroke({ color: style.stroke ?? 0xffffff, width: style.strokeWidth * ctx.pixel });
  },
  // Optional fast path for chunks: when present, chunks write triangles with it instead of
  // using Graphics (several times less build time and memory at hundreds of thousands of
  // shapes). The selected/hovered look is still drawn with `draw`.
  // Positions are image px; pass stroke widths in screen px as they are (the shader applies the zoom).
  build: (out, shape, style) => {
    const color = packColor(style.stroke ?? 0xffffff, style.strokeAlpha);
    out.stroke(
      [shape.x - shape.radius, shape.y, shape.x + shape.radius, shape.y],
      false,
      style.strokeWidth,
      color,
    );
    out.stroke(
      [shape.x, shape.y - shape.radius, shape.x, shape.y + shape.radius],
      false,
      style.strokeWidth,
      color,
    );
  },
});
```

`MeshBuilder` (`@annotix/pixi`) provides `fillRect`, `fillConvex`, `fillPolygon` (holes included, earcut), `stroke`, `fillCircle` and `fillSquare`. Positions are image px, while `stroke` widths and `fillCircle` radii are screen px. A built mesh therefore keeps exact widths while zooming and needs no rebuild when zooming out (only zooming in rebuilds, for detail). Zoomed out, shapes under 3 px become a dot instead of going through `draw`/`build`; set `dot: false` for shapes that must always be drawn themselves.

## Decorators: attach anything to annotations

Info tags, scores, icons, buttons and edit cards are decorators. **What they look like is entirely up to you** (PixiJS objects or HTML elements); **when and how many exist is up to Annotix**.

```ts
// PixiJS objects: light even by the hundreds (BitmapText recommended)
engine.addDecorator('info', {
  kind: 'pixi',
  anchor: 'top-left',
  offset: [0, -16],
  minScreenSize: 56, // not on annotations smaller than 56 screen px
  maxCount: 400, // at most 400 at once (larger annotations first)
  avoidOverlap: true, // hide on overlap: selected > hovered > larger wins ({ priority, padding } to tune)
  create: (annotation, state, ctx) => makeTag(annotation),
  update: (view, annotation, state, ctx) => setTagText(view, annotation), // enables reuse from the pool
});

// HTML elements: maximum freedom (buttons, inputs, ...). Keep them few
engine.addDecorator('card', {
  kind: 'html',
  anchor: 'top-right',
  withState: 'selected', // only selected ones (looked up in the state table, cheaper than a filter)
  keepInView: 8, // pushed inward instead of being cut off at the screen edge
  create: (annotation) => renderCard(annotation),
});
```

The performance safeguards are built in and cannot be turned off from a decorator:

- Views exist only for visible annotations that pass `minScreenSize` and `filter`.
- A cap on live views (`maxCount`, default 500 for PixiJS / 100 for HTML) and on creations per frame (`createBudget`).
- With `update`, views that leave the screen are reused for other annotations instead of being dropped.
- While panning and zooming views are only moved; who gets one is re-decided at most every 100 ms.
- At zooms where nothing can be big enough, the spatial query is skipped entirely.

With `space: 'image'`, PixiJS and HTML views stick to the image and scale and rotate with it (text is never mirrored on flips).

Text labels come ready-made as `textLabel`: badges, or outlined text that reads on any background.

```ts
import { textLabel } from '@annotix/pixi';

engine.addDecorator(
  'label',
  textLabel({
    text: (annotation, state, ctx) => `${annotation.classId} · ${Math.round(ctx.bounds.width)}px`,
    background: (annotation, state) => (state.selected ? 0xffffff : colorOf(annotation)), // omit for outlined text
    color: (annotation, state) => (state.selected ? 0x000000 : 0xffffff),
    anchor: 'top-left', // 'outside' (default): above the shape; align: 'inside' to put it within
    minScreenSize: 40,
  }),
);
```

## Edit handles (`@annotix/edit`)

```ts
import { createEditor, keepInside } from '@annotix/edit';

const editor = createEditor(engine, {
  onChange: ({ phase, before, after }) => phase === 'end' && undoStack.push({ before, after }),
  snap: ([x, y]) => [Math.round(x), Math.round(y)], // optional: snap to the pixel grid
  constrain: keepInside({ x: 0, y: 0, ...engine.viewport.imageSize }), // optional: stay inside the image
  editable: (annotation, state) => !state.locked, // optional: no handles, drags or nudges on locked annotations
});
editor.attach(selectedId); // your tool decides the selection, the editor does the editing
editor.startMove(event); // select and drag in one click
editor.nudge(dx, dy); // move with the keyboard
```

- Boxes and ellipses: resize from 8 handles (Shift keeps the ratio, Alt from the center), rotation handle (Shift snaps to 15°), exact when rotated.
- Polygons and polylines: move vertices, drag an edge midpoint to add one, Alt+click or double-click to delete, resize the whole shape.
- Keypoints: move points, resize the whole set.
- Drag the body to move (Shift locks the axis). `editor.cancel()` cancels a drag, for example when Esc is pressed.
- `keepInside(rect)`: moves slide along the border and handles stop at it. Shapes already outside can only move inward.
- Handle look via `look`/`drawHandle`, constraints via `constrain(next, previous, { action, handle })`, snapping via `snap`, per-shape rules via `rules` (custom shapes register an `EditRule`).
- Runs on engine event priorities: grabbing a handle is handled before your tool and stops propagation.

## Events

- Pointer: `pointerdown/move/up/cancel`, `dblclick`, `wheel`. `event.image` (image coordinates), `event.preventNavigation()`, `event.stopPropagation()`.
  - Pen and touch: `event.pointerType` (`'mouse' | 'pen' | 'touch'`), `event.pressure` (0–1, pen pressure), `event.samples()` (every position since the last `pointermove`, in image coordinates; for smooth strokes with pens and high-rate mice).
  - Two fingers always zoom and pan. If a tool had the first finger it gets a `pointercancel`, and the engine drives the viewport until all fingers are up. Works when the viewport implements `zoomBy` and `panBy` (both built-in viewports do).
- `engine.on(type, fn, { priority })`: higher-priority listeners go first.
- `change`: annotations added, updated, removed or replaced (once per call). For syncing lists, panels and stores.
- `statechange`: selection, hover, hidden and other state changes.
- `maskchange`: pixels of a mask attached with `addMask` changed (once per painting call or batch).
- `viewchange`, `render` (frame stats, including shape/mask/decorator/GPU submit times).

Pressing buttons inside HTML decorators does not reach the engine's pointer events (your tools).

## View: image adjustments, guides, stacking order

```ts
// Applies to the image only (annotation colors are untouched). SVG filter on OSD, PixiJS filter on ordinary images.
engine.setImageFilter({ brightness: 1.2, contrast: 1.4, gamma: 0.8, channels: { b: false } });

// Pixel grid (from 8× zoom), fixed-spacing grid, crosshair cursor
engine.setGuides({ pixelGrid: true, grid: { spacing: 512 }, crosshair: true });

// Stacking order: annotation.zIndex (default 0). Drawing and hitTest both follow it.
const changes = engine.bringToFront(ids); // [{ before, after }] → straight into your undo history
engine.sendToBack(ids);
```

Within one zIndex, smaller shapes are hit first. Bringing a mask object to the front raises its pixel layer as well.

## Minimap

`<AnnotixMinimap>` (`@annotix/react`) works with any viewport (OpenSeadragon, ordinary images, your own). It only uses the engine's image size, `screenToImage` and `panTo`. It draws a thumbnail, one dot per annotation (masks in their painted shape, from `tileThumb`) and the visible area; click or drag to move there. Annotations are written straight to pixels without paths and redrawn only after edits settle; moving the view redraws just the view rectangle.

```tsx
import { AnnotixMinimap } from '@annotix/react';

<AnnotixMinimap
  engine={engine}
  thumbnail="/slide_files/9/0_0.jpeg" // a URL, <img> or <canvas>; optional
  labelColor={useCallback(
    (annotation) => (hidden.has(annotation.classId) ? undefined : colorOf(annotation)),
    [hidden],
  )}
  size={220}
/>;
```

To keep OSD's own navigator, draw on it instead (`@annotix/osd`):

```ts
import { imageToScreen } from '@annotix/core';
import { addNavigatorLayer } from '@annotix/osd';

// A 2D canvas over the OSD navigator (under its view rectangle). What to draw is yours: dots, bounds, heatmaps...
const nav = addNavigatorLayer(viewer, {
  draw(ctx, transform) {
    // forEach: annotations with their bounds, no copies (a few ms even for 300K)
    engine.forEach((annotation, bounds) => {
      const [x, y] = imageToScreen(
        transform,
        bounds.x + bounds.width / 2,
        bounds.y + bounds.height / 2,
      );
      ctx.fillStyle = cssColorOf(annotation);
      ctx.fillRect(x - 0.5, y - 0.5, 1, 1);
    });
  },
});
engine.on(
  'change',
  debounce(() => nav.redraw(), 300),
); // size and rotation changes redraw on their own
```

## Screenshots

```ts
// The current view as a canvas: image (with adjustments) + annotations, masks, PixiJS decorators, guides
engine
  .snapshot()
  .toBlob((blob) => navigator.clipboard.write([new ClipboardItem({ 'image/png': blob! })]));
engine.snapshot({ image: false }); // annotations only (transparent background)
```

HTML decorators are DOM and are not part of snapshots. Custom viewports include the image by implementing `captureImage()`.

## Shape math (`@annotix/core`)

```ts
import {
  bitmapToPolygons,
  clipShapeToRect,
  convexHull,
  isBuiltinShape,
  isShapeType,
  maskOutlinePoints,
  maskToPolygons,
  minAreaRect,
  polygonDifference,
  polygonUnion,
  shapeArea,
  shapeBounds,
  shapeInsideRect,
  shapeLength,
  shapeToRings,
  translateShape,
} from '@annotix/core';

shapeArea(annotation.shape); // px²; polygons use the renderer's fill rule (crossings count once, holes subtract)
shapeLength(annotation.shape); // perimeter / polyline length
const merged = polygonUnion(...selected.map((annotation) => shapeToRings(annotation.shape)!)); // merge boxes, ellipses, polygons
const cut = polygonDifference(shapeToRings(base.shape)!, shapeToRings(knife.shape)!);
// results are lists of simple polygons → store as { type: 'polygon', rings }

// Minimum-area rotated rectangle (same result as OpenCV minAreaRect) → rotated BBoxShape
minAreaRect(shapeToRings(annotation.shape)![0]!);
minAreaRect(maskOutlinePoints(mask)); // masks: only the end pixels of each row, fast
convexHull(points);

// Image borders
const img = { x: 0, y: 0, ...imageSize };
shapeInsideRect(annotation.shape, img); // did it leave the image?
clipShapeToRect(annotation.shape, img); // clipped pieces: boxes stay boxes, ellipses and rotated boxes become polygons, polylines split, keypoints get visibility 0
shapeBounds(annotation.shape);
translateShape(annotation.shape, dx, dy);

// Shape types (a custom shape's `type` can be any string, so `switch` alone does not narrow)
if (isShapeType(annotation.shape, 'mask')) annotation.shape.maskId;
if (isBuiltinShape(annotation.shape)) annotation.shape.type; // 'bbox' | 'ellipse' | 'polygon' | 'polyline' | 'keypoints' | 'mask'

// Mask → polygons (contour tracing, holes kept, diagonal pixels connected; same as OpenCV findContours)
const polys = maskToPolygons(mask, { simplify: 1, minArea: 4 }); // [outer, ...holes][]
polys.map((rings) => ({ type: 'polygon', rings }));
// value: 7 → only pixels equal to 7 (multi-class masks), region: rect → part of the mask

// Any bitmap (model output masks, flood fills, canvas alpha...) → polygons
// A 256×256 model output placed at its crop: origin = crop top-left, scale = crop size / 256
bitmapToPolygons(bits, 256, 256, { threshold: 127, origin: [cropX, cropY], scale: cropW / 256 });
```

## Other extension points

- Draw drafts, handles and cursors in `engine.layers.overlay` (image coordinates) and `engine.layers.screen` (screen coordinates).
- Implement `ViewportAdapter` to support other viewers (add `zoomBy` and `panBy` for two-finger zoom).
- `engine.forEach((annotation, bounds) => ...)`: iterate everything (no copies, bounds included). `getAll()` only when you need a copy.
- `engine.forEachIn(rect, (annotation, bounds) => ...)`: the same within an area. `query(rect)` only when you need an array.
- `engine.isVisible(id)`: whether it is actually drawn given style and state (hidden classes are left out of hitTest too).

## React

```tsx
import type { Annotix } from '@annotix/pixi';
import { AnnotixView, useAnnotixSelection } from '@annotix/react';
import { useState } from 'react';

function App() {
  const [engine, setEngine] = useState<Annotix>();
  // Ids with the flag; re-renders only when they change ('hovered' etc. work too)
  const selectedIds = useAnnotixSelection(engine);
  return (
    <AnnotixView createViewport={createViewport} annotationStyle={style} onReady={setEngine}>
      <MyTools /> {/* useAnnotix(), useAnnotixEvent() inside */}
    </AnnotixView>
  );
}
```

- `annotations` on `<AnnotixView>` is compared by object identity per id, so keep unchanged annotations as the same objects.
- `options` takes the `createAnnotix` options and is read once at mount. `onError` receives setup errors.
- Inside the view: `useAnnotix`, `useAnnotixEvent`. With an engine from `onReady`: `useAnnotixEvent`, `useAnnotixSelection`.

## Errors

`AnnotixError.code`: `INVALID_ARGUMENT INVALID_STATE LOAD NOT_FOUND UNSUPPORTED`. Use `isAnnotixError(error, 'LOAD')` to tell an image that failed to load from other errors.

## Limitations

- **Gamma** in `setImageFilter` works with OpenSeadragon only. Ordinary images ignore it.
- **HTML decorators** are DOM elements, so `engine.snapshot()` leaves them out.
- **Dashed shapes** are rebuilt when the zoom changes. Use dashes for the shapes that need them, not for all.
- **One recording at a time** per `MaskData`. A second `record()` before `end()` throws `INVALID_STATE`.
- **`panTo` without viewport support** falls back to `fitBounds`, which is right for unrotated views only. Both built-in viewports support `panTo`.
- **Two-finger zoom** while a tool holds the first finger needs a viewport with `zoomBy` and `panBy`.
