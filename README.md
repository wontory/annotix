<img src="apps/playground/public/logo.svg" width="64" height="64" alt="" />

# Annotix

[![CI](https://github.com/wontory/annotix/actions/workflows/ci.yml/badge.svg)](https://github.com/wontory/annotix/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/@annotix/core)](https://www.npmjs.com/package/@annotix/core) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A rendering engine that **draws** deep-learning annotations fast on top of large, high-resolution images. It renders with PixiJS v8 and shows gigapixel images through OpenSeadragon. Drawing tools, data storage, undo, shortcuts, UI and format conversion belong to your app; Annotix gives you the building blocks for them.

**[Demo](https://annotix-playground.vercel.app)** · [Documentation](#documentation) · [Packages](#packages)

## Features

- **Built for scale**: 300K annotations load in under a second, and panning and zooming stay at 60 frames per second for most frames (Apple M1 Pro, [measured](docs/benchmarks/README.md#playground-pan-and-zoom-browser-300k-annotations)).
- **Always aligned**: image and annotations are drawn in the same frame while zooming, and stay exact under OpenSeadragon rotation and flips.
- **Every common shape**: boxes, circles/ellipses (rotatable), polygons (with holes), polylines, keypoints and pixel masks. Custom shapes can be registered.
- **Sparse masks**: only painted 512 px tiles are stored. Painting 40,000² px takes about 0.4 MB.
- **Exact strokes**: stroke widths and keypoint sizes are in screen px and stay exact while zooming.
- **Building blocks for tools**: pointer events in image coordinates, hit testing, overlay layers and a mask painting API.
- **Decorators**: attach PixiJS objects or HTML elements to annotations, with built-in limits that keep them fast.

## Packages

| Package | Role |
| --- | --- |
| [`@annotix/core`](packages/core) | Types, coordinate transforms, geometry, spatial index, tiled masks (`MaskData`). No DOM or renderer dependency |
| [`@annotix/pixi`](packages/pixi) | Rendering engine `createAnnotix()`, viewport for ordinary images `createImageViewport()` |
| [`@annotix/osd`](packages/osd) | OpenSeadragon viewport `createOsdViewport()` |
| [`@annotix/react`](packages/react) | `<AnnotixView>`, `<AnnotixMinimap>`, `useAnnotix()`, `useAnnotixEvent()` |
| [`@annotix/edit`](packages/edit) | (optional) Transform handles: resize, rotate, move and vertex editing `createEditor()` |

## Installation

```bash
pnpm add @annotix/core @annotix/pixi @annotix/osd pixi.js openseadragon
```

Add `@annotix/react` for the React components and `@annotix/edit` for the edit handles. `@annotix/osd` and `openseadragon` are only needed for gigapixel images.

## Quick start

```ts
import { MaskData } from '@annotix/core';
import { createOsdViewport } from '@annotix/osd';
import { createAnnotix } from '@annotix/pixi';
import OpenSeadragon from 'openseadragon';

const viewer = OpenSeadragon({ element, tileSources: '/slide.dzi' });
const engine = await createAnnotix({ viewport: await createOsdViewport(viewer) });

// You own the data; tell Annotix only what changed.
engine.setAnnotations(list); // bulk load
engine.add(annotation);
engine.update(annotation);
engine.remove(id);

// Style: anything per class and state
engine.setStyle((annotation, state) => ({
  stroke: colorOf(annotation.classId),
  strokeWidth: state.selected ? 3 : 1.5,
  fill: colorOf(annotation.classId),
  fillAlpha: state.hovered ? 0.3 : 0.1,
}));

// Tools are yours to build
engine.on('pointerdown', (event) => {
  const [hit] = engine.hitTest(event.image);
  if (hit) {
    event.preventNavigation(); // this drag belongs to my tool, not to panning
    engine.setExclusiveState('selected', [hit.id]);
  }
});

// Masks: the data is yours, Annotix redraws only the tiles that changed
const mask = new MaskData(engine.viewport.imageSize);
engine.addMask('tumor', mask, { color: 0xff5c5c, alpha: 0.45 });
const recorder = mask.record(); // record for undo
mask.paintStroke(x0, y0, x1, y1, radius);
undoStack.push(recorder.end()); // later: mask.applyPatch(patch, 'undo')
```

## Playground

A full annotation app lives in [`apps/playground`](apps/playground) and runs at [annotix-playground.vercel.app](https://annotix-playground.vercel.app). It covers drawing and editing tools, masks, a magic wand, prediction comparison, COCO import/export and a load test of up to 300K annotations, using only the public Annotix API.

The tiles of its default image are not in the repository. Create them once:

```bash
pnpm --filter @annotix/playground prepare:image   # downloads from Wikimedia and cuts Deep Zoom tiles (~30 s, 217 MB)
```

## Documentation

- [Guide](docs/guide.md): the full API by topic
  - [styles](docs/guide.md#style-presets-ground-truth-vs-predictions-onion-skin), [masks](docs/guide.md#masks-as-objects), [custom shapes](docs/guide.md#extending), [decorators](docs/guide.md#decorators-attach-anything-to-annotations), [edit handles](docs/guide.md#edit-handles-annotixedit), [events](docs/guide.md#events)
  - [view and stacking order](docs/guide.md#view-image-adjustments-guides-stacking-order), [minimap](docs/guide.md#minimap), [screenshots](docs/guide.md#screenshots), [shape math](docs/guide.md#shape-math-annotixcore), [React](docs/guide.md#react), [limitations](docs/guide.md#limitations)
- [Architecture](docs/architecture.md): layers, what happens in a frame and how it stays fast
- [Benchmarks](docs/benchmarks/README.md)
- [Playground](apps/playground/README.md): images, features and code structure of the example app

## Development

```bash
pnpm install       # also installs the git hooks (lefthook)
pnpm test          # vitest
pnpm typecheck     # tsc
pnpm lint          # oxlint + Steiger
pnpm fmt           # oxfmt
pnpm build         # tsdown
pnpm bench         # benchmarks (supports --quick: pnpm --filter @annotix/benchmarks bench:quick)
pnpm dev           # playground
```

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org) (`feat: ...`, `fix: ...`, `docs: ...`). On commit, lefthook runs oxfmt, oxlint, tsc and commitlint. See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## Releasing

Packages are versioned with [Changesets](https://github.com/changesets/changesets). All `@annotix/*` packages share one version.

1. Run `pnpm changeset` in your branch, pick the bump and commit the generated file with your change.
2. When it lands on `main`, the Release workflow opens a `chore: version packages` pull request that bumps versions and updates the changelogs.
3. Merging that pull request publishes the new versions to npm through trusted publishing and creates the git tags and GitHub releases.

## License

[MIT](LICENSE)
