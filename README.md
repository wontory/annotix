# annotix

A rendering engine that **draws** deep-learning annotations fast on top of large, high-resolution images.
It renders with PixiJS v8 and shows gigapixel images through OpenSeadragon.

**Demo:** https://annotix-playground.vercel.app

annotix only does **rendering**. Drawing tools, data storage, undo, shortcuts, UI and format conversion belong to your app;
annotix gives you the building blocks to make them easily (pointer events in image coordinates, hit testing, overlay layers, a mask painting API).

- 100k annotations on a 200,000 × 200,000 image: the fully zoomed-out view is a few dozen draw objects (quadtree LOD chunks)
- 300k annotations: about 0.8 s to load, pan/zoom p99 about 40 ms (RTX 3070). Built-in shapes skip PixiJS `Graphics` and are written straight into typed arrays by a mesh builder, which takes less than half the memory; shapes under 3 screen px become 4-vertex dots. Stroke widths and keypoint sizes are applied in screen px by the shader, so they stay exact while zooming and chunks are not rebuilt when zooming out. Rebuilds after a zoom-level change are spread over frames within a time budget (8 ms by default), and the previous level stays up until they finish
- The spatial index keeps bulk-loaded annotations in a static Flatbush tree and only later edits in rbush
- Image and annotations are drawn in the same frame while zooming, so they never drift apart
- Masks store only painted 512 px tiles: uniform tiles as a single value, idle tiles RLE-compressed. Painting 40,000² px takes about 0.4 MB
- Only mask tiles on screen are uploaded as textures, and uniform tiles share a 1×1 texture. Zoomed out, a pyramid packs many tiles into one texture (about 128²), so even huge masks stay at a few hundred sprites. Lower levels come from per-tile cached thumbnails (`tileThumb`) without decoding tiles
- Exact under OpenSeadragon rotation and flips
- Boxes, circles/ellipses (rotatable), polygons (with holes), polylines, keypoints, pixel masks. Custom shapes can be registered

## Packages

| Package          | Contents                                                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `@annotix/core`  | Types, coordinate transforms, geometry, spatial index, tiled masks (`MaskData`). No DOM or renderer dependency |
| `@annotix/pixi`  | Rendering engine `createAnnotix()`, viewport for ordinary images `createImageViewport()`                       |
| `@annotix/osd`   | OpenSeadragon viewport `createOsdViewport()`                                                                   |
| `@annotix/react` | `<AnnotixView>`, `<AnnotixMinimap>`, `useAnnotix()`, `useAnnotixEvent()`                                       |
| `@annotix/edit`  | (optional) Transform handles: resize, rotate, move and vertex editing `createEditor()`                         |

## Usage

```ts
import OpenSeadragon from 'openseadragon';
import { createOsdViewport } from '@annotix/osd';
import { createAnnotix } from '@annotix/pixi';
import { MaskData } from '@annotix/core';

const viewer = OpenSeadragon({ element, tileSources: '/slide.dzi' });
const engine = await createAnnotix({ viewport: await createOsdViewport(viewer) });

// You own the data; tell annotix only what changed.
engine.setAnnotations(list); // bulk load
engine.add(a);
engine.update(a);
engine.remove(id);

// Style: anything per class and state
engine.setStyle((a, s) => ({
  stroke: colors[a.classId],
  strokeWidth: s.selected ? 3 : 1.5,
  fill: colors[a.classId],
  fillAlpha: s.hovered ? 0.3 : 0.1,
}));

// Tools are yours to build
engine.on('pointerdown', (e) => {
  const [hit] = engine.hitTest(e.image);
  if (hit) {
    e.preventNavigation(); // this drag belongs to my tool, not to panning
    engine.setExclusiveState('selected', [hit.id]);
  }
});

// Masks: the data is yours, annotix redraws only the tiles that changed
const mask = new MaskData(viewer.world.getItemAt(0).getContentSize());
engine.addMask('tumor', mask, { color: 0xff5c5c, alpha: 0.45 });
const rec = mask.record(); // record for undo
mask.paintStroke(x0, y0, x1, y1, radius);
history.push(rec.end()); // later: mask.applyPatch(patch, 'undo')
```

### Style presets: ground truth vs. predictions, onion skin

These are just style functions, so the common ones come ready-made (`@annotix/pixi`).
They are all plain `StyleFunction`s and can wrap each other.

```ts
import { classStyle, compareStyle, ghostStyle } from '@annotix/pixi';

// Class colours, hidden classes, hover and selection look
const base = classStyle({ colors: { cell: 0x4c8dff, vessel: 0x33c48d }, hidden: ['artifact'] });

// Ground truth vs. model output: predictions dashed and unfilled, low scores hidden
engine.setStyle(
  compareStyle({
    base,
    isPrediction: (a) => (a.data as Meta).source === 'model',
    score: (a) => (a.data as Meta).score,
    minScore: 0.5, // when the slider moves, call setStyle again with the new value
    fadeByScore: true, // fade by confidence
    show: 'both', // 'truth' | 'predictions'
  }),
);

// Onion skin: add the other frame's annotations under their own ids and set a state flag
engine.add(prevFrame.map((a) => ({ ...a, id: `prev:${a.id}` })));
engine.setState(ids, { ghost: true });
engine.setStyle(ghostStyle(base, { alpha: 0.35 })); // faint and dashed
engine.hitTest(p, { filter: (a) => !engine.getState(a.id).ghost }); // keep them out of selection
```

Dashes are available to any style function as `style.dash` (`[on px, off px]`, in screen px).
Chunks containing dashes are rebuilt when the zoom changes, so give them only to the shapes that need them.
Custom shapes can draw the same dashes with `drawPath(g, points, closed, style, ctx)` (Graphics) and `MeshBuilder.strokeDashed`.

### Masks as objects

A `{ type: 'mask', maskId }` shape turns a mask into an annotation. Selection, hover, hit testing and decorators work as usual,
and painting updates its bounds by recomputing only the tiles that changed.

```ts
const m = new MaskData(imageSize);
engine.addMask('m1', m, { color: 0xff5c5c, alpha: 0.45 });
engine.add({ id: 'm1', classId: 'tumor', shape: { type: 'mask', maskId: 'm1' } });
m.paintStroke(x0, y0, x1, y1, r); // the annotation's bounds and hit area follow
```

- A selected or hovered mask annotation is drawn stronger, with its bounds outlined
- Removing or hiding the annotation hides the mask pixels too; adding it back (undo) restores them. The pixel data is untouched
- One mask per class (semantic) and one per object (instance) can be mixed. Masks without an annotation are always shown
- `mask.getBounds()` gives the extent of the painted pixels (cached per tile)
- `shape.offset: [dx, dy]` draws and hit-tests the mask shifted without touching the data. `@annotix/edit` drags masks this way (free previews); apply it to the pixels on drop with `mask.translate(dx, dy)`. `translate` works tile by tile, so uniform areas stay uniform, and it can be undone with `record()`

### Mask memory

| Tile state                     | Memory                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------- |
| Never painted                  | 0                                                                                     |
| Uniform (all one value)        | One value                                                                             |
| Idle                           | RLE-compressed (usually tens of bytes to a few KB)                                    |
| Recently read or being painted | 256 KB raw; above `maxRawBytes` in total (64 MB by default) the oldest are compressed |

- Values are 0–255, so model probability maps (soft masks) fit as they are
- Large polygon fills set fully covered tiles to a single value without touching their pixels
- Undo records (`MaskPatch`) are stored compressed too: painting a large area costs tens of KB
- `mask.getValue(x, y)`, `mask.memory()`, `mask.encodeTile()` / `setEncodedTile()` (for saving and loading), `engine.hitTestMasks(point)`

For ordinary images use `createImageViewport({ element, source: url })`.

Moving the view: `engine.focus(ids)` (zoom to annotations), `engine.reveal(ids)` (keep the zoom, move only if off screen; for stepping through annotations with the keyboard), `engine.panTo(point)`, `engine.fitBounds(rect)`.

### Extending

```ts
engine.registerShape('cross', {
  bounds: (s) => ({ x: s.x - s.r, y: s.y - s.r, width: s.r * 2, height: s.r * 2 }),
  hitTest: (s, x, y, tol) => Math.hypot(x - s.x, y - s.y) <= s.r + tol,
  draw: (g, s, style, ctx) => {
    g.moveTo(s.x - s.r, s.y)
      .lineTo(s.x + s.r, s.y)
      .moveTo(s.x, s.y - s.r)
      .lineTo(s.x, s.y + s.r);
    g.stroke({ color: style.stroke ?? 0xffffff, width: style.strokeWidth * ctx.pixel });
  },
  // Optional fast path for chunks: when present, chunks write triangles with it instead of
  // using Graphics (several times less build time and memory at hundreds of thousands of
  // shapes). The selected/hovered look is still drawn with `draw`.
  // Positions are image px; pass stroke widths in screen px as they are (the shader applies the zoom).
  build: (out, s, style) => {
    const c = packColor(style.stroke ?? 0xffffff, style.strokeAlpha);
    out.stroke([s.x - s.r, s.y, s.x + s.r, s.y], false, style.strokeWidth, c);
    out.stroke([s.x, s.y - s.r, s.x, s.y + s.r], false, style.strokeWidth, c);
  },
});
```

`MeshBuilder` (`@annotix/pixi`) provides `fillRect`, `fillConvex`, `fillPolygon` (holes included, earcut), `stroke`, `fillCircle` and `fillSquare`. Positions are image px, while `stroke` widths and `fillCircle` radii are screen px. A built mesh therefore keeps exact widths while zooming and needs no rebuild when zooming out (only zooming in rebuilds, for detail). Zoomed out, shapes under 3 px become a dot instead of going through `draw`/`build`; set `dot: false` for shapes that must always be drawn themselves.

### Decorators: attach anything to annotations

Info tags, scores, icons, buttons and edit cards are decorators.
**What they look like is entirely up to you** (PixiJS objects or HTML elements); **when and how many exist is up to annotix**.

```ts
// PixiJS objects: light even by the hundreds (BitmapText recommended)
engine.addDecorator('info', {
  kind: 'pixi',
  anchor: 'top-left',
  offset: [0, -16],
  minScreenSize: 56, // not on annotations smaller than 56 screen px
  maxCount: 400, // at most 400 at once (larger annotations first)
  avoidOverlap: true, // hide on overlap: selected > hovered > larger wins ({ priority, padding } to tune)
  create: (a, state, ctx) => makeTag(a),
  update: (view, a, state, ctx) => setTagText(view, a), // enables reuse from the pool
});

// HTML elements: maximum freedom (buttons, inputs, ...). Keep them few
engine.addDecorator('card', {
  kind: 'html',
  anchor: 'top-right',
  withState: 'selected', // only selected ones (looked up in the state table, cheaper than a filter)
  keepInView: 8, // pushed inwards instead of being cut off at the screen edge
  create: (a) => renderCard(a),
});
```

The performance safeguards are built in and cannot be turned off from a decorator:

- Views exist only for visible annotations that pass `minScreenSize` and `filter`
- A cap on live views (`maxCount`, default 500 for PixiJS / 100 for HTML) and on creations per frame (`createBudget`)
- With `update`, views that leave the screen are reused for other annotations instead of being dropped
- While panning and zooming views are only moved; who gets one is re-decided at most every 100 ms
- At zooms where nothing can be big enough, the spatial query is skipped entirely

With `space: 'image'`, PixiJS and HTML views stick to the image and scale and rotate with it (text is never mirrored on flips).

Text labels come ready-made as `textLabel`: badges, or outlined text that reads on any background.

```ts
import { textLabel } from '@annotix/pixi';

engine.addDecorator(
  'label',
  textLabel({
    text: (a, state, ctx) => `${a.classId} · ${Math.round(ctx.bounds.width)}px`,
    background: (a, state) => (state.selected ? 0xffffff : colorOf(a)), // omit for outlined text
    color: (a, state) => (state.selected ? 0x000000 : 0xffffff),
    anchor: 'top-left', // 'outside' (default): above the shape; align: 'inside' to put it within
    minScreenSize: 40,
  }),
);
```

### Edit handles (`@annotix/edit`)

```ts
import { createEditor, keepInside } from '@annotix/edit';

const editor = createEditor(engine, {
  onChange: ({ phase, before, after }) => phase === 'end' && history.push({ before, after }),
  snap: ([x, y]) => [Math.round(x), Math.round(y)], // optional: snap to the pixel grid
  constrain: keepInside({ x: 0, y: 0, ...engine.viewport.imageSize }), // optional: stay inside the image
  editable: (a, state) => !state.locked, // optional: no handles, drags or nudges on locked annotations
});
editor.attach(selectedId); // your tool decides the selection, the editor does the editing
editor.startMove(e); // select and drag in one click
editor.nudge(dx, dy); // move with the keyboard
```

- Boxes and ellipses: resize from 8 handles (Shift keeps the ratio, Alt from the centre), rotation handle (Shift snaps to 15°), exact when rotated
- Polygons and polylines: move vertices, drag an edge midpoint to add one, Alt+click or double-click to delete, resize the whole shape
- Keypoints: move points, resize the whole set
- Drag the body to move (Shift locks the axis), Esc cancels a drag (`editor.cancel()`)
- `keepInside(rect)`: moves slide along the border and handles stop at it. Shapes already outside can only move inwards
- Handle look via `look`/`drawHandle`, constraints via `constrain(next, prev, { action, handle })`, snapping via `snap`, per-shape rules via `rules` (custom shapes register an `EditRule`)
- Runs on engine event priorities: grabbing a handle is handled before your tool and stops propagation

### Events

- Pointer: `pointerdown/move/up/cancel`, `dblclick`, `wheel`. `e.image` (image coordinates), `e.preventNavigation()`, `e.stopPropagation()`
  - Pen and touch: `e.pointerType` (`'mouse' | 'pen' | 'touch'`), `e.pressure` (0–1, pen pressure), `e.samples()` (every position since the last `pointermove`, in image coordinates; for smooth strokes with pens and high-rate mice)
  - Two fingers always zoom and pan. If a tool had the first finger it gets a `pointercancel`, and the engine drives the viewport until all fingers are up. Works when the viewport implements `zoomBy` and `panBy` (both built-in viewports do)
- `engine.on(type, fn, { priority })`: higher-priority listeners go first
- `change`: annotations added, updated, removed or replaced (once per call). For syncing lists, panels and stores
- `statechange`: selection, hover, hidden and other state changes
- `maskchange`: pixels of a mask attached with `addMask` changed (once per painting call or batch)
- `viewchange`, `render` (frame stats, including shape/mask/decorator/GPU submit times)

Pressing buttons inside HTML decorators does not reach the engine's pointer events (your tools).

### View: image adjustments, guides, stacking order

```ts
// Applies to the image only (annotation colours are untouched). SVG filter on OSD, PixiJS filter on ordinary images.
engine.setImageFilter({ brightness: 1.2, contrast: 1.4, gamma: 0.8, channels: { b: false } });

// Pixel grid (from 8× zoom), fixed-spacing grid, crosshair cursor
engine.setGuides({ pixelGrid: true, grid: { spacing: 512 }, crosshair: true });

// Stacking order: annotation.zIndex (default 0). Drawing and hitTest both follow it.
const changes = engine.bringToFront(ids); // [{ before, after }] → straight into your undo history
engine.sendToBack(ids);
```

Within one zIndex, smaller shapes are hit first. Bringing a mask object to the front raises its pixel layer as well.

### Minimap

`<AnnotixMinimap>` (`@annotix/react`) works with any viewport (OpenSeadragon, ordinary images, your own). It only uses the engine's image size, `screenToImage` and `panTo`. It draws a thumbnail, one dot per annotation (masks in their painted shape, from `tileThumb`) and the visible area; click or drag to move there. Annotations are written straight to pixels without paths and redrawn only after edits settle; moving the view redraws just the view rectangle.

```tsx
<AnnotixMinimap
  engine={engine}
  thumbnail="/slide_files/9/0_0.jpeg" // a URL, <img> or <canvas>; optional
  labelColor={useCallback((a) => (hidden.has(a.classId) ? null : colorOf(a)), [hidden])}
  size={220}
/>
```

To keep OSD's own navigator, draw on it instead (`@annotix/osd`):

```ts
import { addNavigatorLayer } from '@annotix/osd';

// A 2D canvas over the OSD navigator (under its view rectangle). What to draw is yours: dots, bounds, heatmaps...
const nav = addNavigatorLayer(viewer, {
  draw(ctx, t) {
    // forEach: annotations with their bounds, no copies (a few ms even for 300k)
    engine.forEach((a, b) => {
      const [x, y] = imageToScreen(t, b.x + b.width / 2, b.y + b.height / 2);
      ctx.fillStyle = colorOf(a);
      ctx.fillRect(x - 0.5, y - 0.5, 1, 1);
    });
  },
});
engine.on(
  'change',
  debounce(() => nav.redraw(), 300),
); // size and rotation changes redraw on their own
```

### Screenshots

```ts
// The current view as a canvas: image (with adjustments) + annotations, masks, PixiJS decorators, guides
engine
  .snapshot()
  .toBlob((b) => navigator.clipboard.write([new ClipboardItem({ 'image/png': b! })]));
engine.snapshot({ image: false }); // annotations only (transparent background)
```

HTML decorators are DOM and are not part of snapshots. Custom viewports include the image by implementing `captureImage()`.

### Shape math (`@annotix/core`)

```ts
import {
  polygonDifference,
  polygonUnion,
  shapeArea,
  shapeLength,
  shapeToRings,
} from '@annotix/core';

shapeArea(a.shape); // px²; polygons use the renderer's fill rule (crossings count once, holes subtract)
shapeLength(a.shape); // perimeter / polyline length
const merged = polygonUnion(...selected.map((a) => shapeToRings(a.shape)!)); // merge boxes, ellipses, polygons
const cut = polygonDifference(shapeToRings(base.shape)!, shapeToRings(knife.shape)!);
// results are lists of simple polygons → store as { type: 'polygon', rings }

// Minimum-area rotated rectangle (same result as OpenCV minAreaRect) → rotated BBoxShape
minAreaRect(shapeToRings(a.shape)![0]);
minAreaRect(maskOutlinePoints(mask)); // masks: only the end pixels of each row, fast
convexHull(points);

// Image borders
const img = { x: 0, y: 0, ...imageSize };
shapeInsideRect(a.shape, img); // did it leave the image?
clipShapeToRect(a.shape, img); // clipped pieces: boxes stay boxes, ellipses and rotated boxes become polygons, polylines split, keypoints get visibility 0
shapeBounds(a.shape);
translateShape(a.shape, dx, dy);

// Mask → polygons (contour tracing, holes kept, diagonal pixels connected; same as OpenCV findContours)
const polys = maskToPolygons(mask, { simplify: 1, minArea: 4 }); // [outer, ...holes][]
polys.map((rings) => ({ type: 'polygon', rings }));
// value: 7 → only pixels equal to 7 (multi-class masks), region: rect → part of the mask

// Any bitmap (model output masks, flood fills, canvas alpha...) → polygons
// A 256×256 model output placed at its crop: origin = crop top-left, scale = crop size / 256
bitmapToPolygons(bits, 256, 256, { threshold: 127, origin: [cropX, cropY], scale: cropW / 256 });
```

### React

```tsx
<AnnotixView createViewport={...} annotationStyle={style} onReady={setEngine}>
  <MyTools /> {/* useAnnotix(), useAnnotixEvent() inside */}
</AnnotixView>

const selectedIds = useAnnotixSelection(engine); // ids with the flag; re-renders only when they change ('hovered' etc. work too)
```

### Other extension points

- Draw drafts, handles and cursors in `engine.layers.overlay` (image coordinates) and `engine.layers.screen` (screen coordinates)
- Implement `ViewportAdapter` to support other viewers (add `zoomBy` and `panBy` for two-finger zoom)
- `engine.forEach((a, bounds) => ...)`: iterate everything (no copies, bounds included). `getAll()` only when you need a copy
- `engine.forEachIn(rect, (a, bounds) => ...)`: the same within an area. `query(rect)` only when you need an array
- `engine.isVisible(id)`: whether it is actually drawn given style and state (hidden classes are left out of hitTest too)

## Development

```sh
pnpm install      # also installs the git hooks (lefthook)
pnpm dev          # example app (apps/playground)
pnpm test         # unit tests
pnpm e2e          # Playwright E2E
pnpm typecheck && pnpm lint && pnpm build   # lint = oxlint + oxfmt --check + Steiger
pnpm format       # oxfmt, then oxlint --fix
```

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org) (`feat: ...`, `fix: ...`, `docs: ...`).
commitlint checks them in the `commit-msg` hook, and the `pre-commit` hook runs oxlint and oxfmt on staged files.

The example app's default image is Bruegel's _The Tower of Babel_ (30,000 × 21,952, public domain). The tiles are not in the repository; create them once:

```sh
pnpm --filter playground prepare:image   # downloads from Wikimedia and cuts Deep Zoom tiles (~30 s, 217 MB)
```

It also has a real pathology slide (TCGA-LGG H&E from [NCI Imaging Data Commons](https://portal.imaging.datacommons.cancer.gov/), CC BY 3.0, about 7 gigapixels, online), a synthetic 200k × 200k image (offline) and an ordinary image (PixiJS),
with example tools for boxes, circles/ellipses, polygons, select/edit, brush/eraser and a ruler; union, difference and intersection of a selection; conversion to rotated boxes (minAreaRect); masks to polygons; vertex simplification; warnings, clipping and move limits for annotations outside the image; Tab to step through annotations; an annotation list (search, sort, virtual scrolling); hiding overlapping tags; a magic wand (screen capture + flood fill + `bitmapToPolygons`); locking (L); number keys to pick a class and highlight it on screen; the same minimap for every image (annotations shown, click or drag to move);
prediction comparison (dashed, minimum score, truth only / predictions only), image adjustments and pixel grid, saving/copying the view, COCO JSON export/import, undo, a load test (up to 300k annotations), performance stats and dark/light themes. Press `?` for shortcuts.
Pick the image in the URL, e.g. `?src=gigapixel` (E2E uses the offline synthetic image).
Every feature of the example uses only the public annotix API.

The example app follows [Feature-Sliced Design](https://feature-sliced.design/). Layers import only downwards and slices are public only through `index.ts` (`@/<layer>/<slice>`). [Steiger](https://github.com/feature-sliced/steiger) checks the structure in `pnpm lint`.

```
apps/playground/src/
├── app/        entry point, theme, global styles
├── pages/      workspace: wires the top bar, tool rail, viewer and inspector tabs; owns shortcuts
├── widgets/    tool rail and tool options bar, inspector panels (classes, selection summary, annotation list, display, prediction comparison, view, image, data, performance), status bar, shortcut help
├── features/   annotate (drawing and editing tools, magic wand), convert-shape, coco-io, snapshot, select-adjacent, flash-class, compare-predictions
├── entities/   annotation (classes, locking, predictions, decorators, sample data), image (image sources and viewports)
└── shared/     ui (components), lib (undo, formatting)
```

Styling uses [Panda CSS](https://panda-css.com) tokens (`apps/playground/panda.config.ts`) and components built on [Zag.js](https://zagjs.com) (`shared/ui`). `styled-system/` is generated by `panda codegen`; the `dev`, `build` and `typecheck` scripts generate it first.

## License

MIT
