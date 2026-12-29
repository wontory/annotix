# Benchmarks

```bash
pnpm bench                                         # 10K / 100K / 300K annotations (about 15 s)
pnpm --filter @annotix/benchmarks bench:quick      # 10K / 100K
```

Results are written to `benchmarks/results/latest.md` and `latest.json` (not committed). Times are medians of repeated runs on the main thread. Scenarios live in [`benchmarks/src/run.ts`](../../benchmarks/src/run.ts).

They cover the work Annotix does on the CPU: the spatial index, mesh building, masks and polygon tools. Drawing needs a GPU and a browser, so frame times are measured separately [below](#playground-pan-and-zoom-browser-300k-annotations). The load test in the [playground](../../apps/playground/README.md) shows them for your own machine.

- Raw results: [2026-12-29 full](2026-12-29-full.md), [2026-12-29 playground](2026-12-29-playground.md)
- Environment: Node 26.15.1, Apple M1 Pro (10 threads), 16 GB

## Annotations

A mix of boxes, ellipses, polygons, polylines and keypoints, spread over a 200,000 × 200,000 px image.

| Scenario                                      |     10K |    100K |    300K |
| --------------------------------------------- | ------: | ------: | ------: |
| Load into the spatial index                   |  1.6 ms | 12.5 ms | 55.2 ms |
| Find what is visible (10,000² px view)        | 0.02 ms | 0.03 ms | 0.08 ms |
| The same with a loop over every annotation    | 0.13 ms |  1.3 ms |  3.8 ms |
| Hit test at a point                           |  1.6 µs |  6.1 µs |  8.1 µs |
| Move 1 annotation in the index                |  1.3 µs |  0.8 µs |  0.8 µs |
| Build the geometry of everything, full detail |   20 ms |  192 ms |  578 ms |
| Build the geometry of everything, as dots     |  0.7 ms |  4.2 ms | 13.8 ms |
| Size of that geometry, full detail            |   30 MB |  296 MB |  886 MB |
| Size of that geometry, as dots                |    1 MB |    8 MB |   25 MB |

## Masks

| Scenario                                |  Result |
| --------------------------------------- | ------: |
| Brush segment, radius 50 px             | 0.03 ms |
| Brush segment, radius 2,000 px          |  2.3 ms |
| Fill a 40,000 × 40,000 px polygon       |  104 ms |
| Memory of that polygon once idle        |  392 KB |
| Memory of 1,000 separate 400 px blobs   |  4.1 MB |
| Undo patch of a 7,200 px long stroke    |   49 KB |
| Undo or redo that stroke                | 0.02 ms |
| Turn a 2,000 px wide mask into polygons | 31.3 ms |

## Playground pan and zoom (browser, 300K annotations)

Production build of the playground (`?src=gigapixel`) in headless Chromium 161 at 1600×1000 and 60 Hz, 2026-12-29, same machine. Each run loads 300K annotations, then zooms in, drags the view and zooms out twice. Frame times are the intervals between animation frames, about 600 per run.

| Run |   Load | Frame, median | Frame, p95 | Frame, p99 |
| --- | -----: | ------------: | ---------: | ---------: |
| 1   | 474 ms |       16.7 ms |    50.0 ms |    99.9 ms |
| 2   | 791 ms |       16.7 ms |    33.4 ms |    50.1 ms |
| 3   | 788 ms |       16.7 ms |    33.4 ms |    83.3 ms |

## Interpretation

- **Looking things up barely depends on the count.** Pointer events and culling stay far below a frame at 300K, where a plain loop would already take 3.8 ms each time.
- **Full detail for everything is the worst case, not a frame.** Annotix builds only the chunks in view, spreads the work over frames (about 8 ms each), and draws shapes under 3 screen px as dots. That is what keeps a zoomed-out view small.
- **Masks cost what their outline costs.** Tiles filled with one value are stored as that value, so a large area takes little memory and long outlines take more.
