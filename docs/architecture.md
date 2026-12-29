# Architecture

## Layers and code locations

```text
Your app (tools, data, undo, UI)
  │
  ├─ @annotix/react   <AnnotixView>, <AnnotixMinimap>, hooks
  ├─ @annotix/edit    transform handles, drawn in the overlay layer
  ├─ @annotix/osd     OpenSeadragon → ViewportAdapter
  │
  ├─ @annotix/pixi
  │    engine            createAnnotix(): frame loop, input, hit testing, events
  │    annotation-layer  chunks of shapes, levels of detail
  │    mesh-builder      shapes → typed arrays, stroke shader
  │    mask-layer        mask tiles → textures
  │    decorator-layer   PixiJS and HTML objects attached to annotations
  │    image-viewport    ViewportAdapter for ordinary images
  │
  └─ @annotix/core       no DOM, no renderer
       shape/       geometry, polygon, hull, measure, shape-ops
       mask/        MaskData (tiles, undo records), RLE, contour tracing
       index/       SpatialIndex: what is in view, what is under the pointer
       view/        image ↔ screen transform, ViewportAdapter, image filter
       utils/       rectangles, event emitter
```

The engine only knows the `ViewportAdapter` interface, so OpenSeadragon and the plain image viewport are interchangeable and `@annotix/pixi` does not depend on OpenSeadragon.

## A frame

A viewport asks for a render in the same frame it draws the image, so annotations never lag behind it. Changes to annotations, styles and masks request a frame of their own. Nothing runs while the view is idle.

1. Read the transform from the viewport and work out which part of the image is visible.
2. Rebuild the annotation chunks that changed, then the mask cells, then the decorators. Each has a budget per frame.
3. Emit `viewchange` if the view moved, and draw.
4. If a budget ran out, continue in the next frame.

Rotation and flips are part of the transform, so everything stays exact under both.

## Annotations

- **Chunks**: shapes are grouped into square cells of the image and each cell is drawn as a few meshes. Cells come in levels, each twice the size of the one below, and the zoom picks the level. Zoomed out over a 200,000 × 200,000 px image with 100k annotations, the view is a few dozen draw objects.
- **Meshes**: built-in shapes are written straight into typed arrays instead of going through PixiJS `Graphics`, which takes less than half the memory. Custom shapes can use either.
- **Dots**: a shape smaller than 3 screen px is drawn as a 4-vertex dot.
- **Strokes**: the shader applies stroke widths and keypoint sizes in screen px. They stay exact during a zoom, and zooming out does not rebuild chunks.
- **Rebuilds** are spread over frames (8 ms each by default). The previous drawing stays up until the new one is complete, so a half-built chunk is never shown.

## Spatial index

Annotations are split by size, and each size has its own tree. Bulk-loaded annotations go into a packed static tree (Flatbush), which is fast to build and small. Annotations added or changed later go into a dynamic one (rbush). Culling, hit testing and `query()` all use this index.

## Masks

- **Storage**: a mask is divided into 512 px tiles and only painted tiles exist. A tile of one value is stored as that value, and a tile that has not been touched for a while is run-length encoded. Painting 40,000 × 40,000 px takes about 0.4 MB.
- **Drawing**: only tiles on screen become textures, and tiles of one value share a 1×1 texture. Zoomed out, one texture of about 128 × 128 texels covers many tiles, so a mask is a few hundred sprites at most. Those are filled from a cached thumbnail of each tile, without decoding it.
- **Edits**: painting marks the changed rows of a tile, and only those are uploaded again.

## Decorators

You decide what a decorator looks like and Annotix decides when it exists: only for annotations in view that pass `minScreenSize` and `filter`, and at most `maxCount` at once. Objects are created within a budget per frame and reused through a pool.

## State ownership

| State                                                          | Owner  |
| -------------------------------------------------------------- | ------ |
| annotations, classes, mask pixels, undo, tools, shortcuts      | App    |
| spatial index, chunks, textures, flags (`selected`, `hovered`) | Engine |

The engine keeps a reference to each annotation you give it and never changes one. The editor reports edits, and your app decides what to store.

## Design decisions

- **Annotix only draws.** Tools, undo and file formats differ between products, so they stay in the app. The engine provides what they all need: events in image px, hit tests and layers to draw on.
- **Your data stays yours.** Annotations are plain objects and masks are `MaskData` you create. You tell the engine what changed, and it redraws only that.
- **Viewers are behind an interface.** `ViewportAdapter` keeps OpenSeadragon out of the renderer, so ordinary images don't need it and other viewers can be added.
- **Shapes are drawn in chunks, not one object each.** Hundreds of thousands of PixiJS objects are too slow to update and cull. The price is that one edit rebuilds a chunk.
- **Masks are sparse tiles.** A full bitmap for a 200,000 × 200,000 px image would take 40 GB. Tiles make memory and uploads follow what was painted.
- **Editing is a separate package.** Apps that only show annotations don't load it, and an app can replace it with its own handles.
