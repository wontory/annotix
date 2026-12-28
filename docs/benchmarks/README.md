# Benchmarks

```bash
pnpm bench                                         # 10K / 100K / 300K annotations (about 20 s)
pnpm --filter @annotix/benchmarks bench:quick      # 10K / 100K
```

Results are written to `benchmarks/results/latest.md` and `latest.json` (not committed). Times are medians of repeated runs on the main thread. Scenarios live in [`benchmarks/src/run.ts`](../../benchmarks/src/run.ts).

They cover the work annotix does on the CPU: the spatial index, mesh building, masks and polygon tools. Drawing itself needs a GPU and a browser, so frame times are not part of this; the load test in the [playground](../../apps/playground/README.md) shows them for your own machine.

- Raw results: [2026-12-28 full](2026-12-28-full.md)
- Environment: Node 26.15.1, Apple M1 Pro (10 threads), 16 GB

## Annotations

A mix of boxes, ellipses, polygons, polylines and keypoints, spread over a 200,000 × 200,000 px image.

| Scenario                                      |     10K |    100K |    300K |
| --------------------------------------------- | ------: | ------: | ------: |
| Load into the spatial index                   |  1.2 ms | 12.8 ms | 53.0 ms |
| Find what is visible (10,000² px view)        | 0.02 ms | 0.02 ms | 0.08 ms |
| The same with a loop over every annotation    | 0.13 ms |  1.2 ms |  3.8 ms |
| Hit test at a point                           |  1.6 µs |  4.6 µs |  9.1 µs |
| Move 1 annotation in the index                |  1.5 µs |  0.8 µs |  0.8 µs |
| Build the geometry of everything, full detail |   20 ms |  192 ms |  580 ms |
| Build the geometry of everything, as dots     |  0.6 ms |  4.2 ms | 13.5 ms |
| Size of that geometry, full detail            |   30 MB |  297 MB |  890 MB |
| Size of that geometry, as dots                |    1 MB |    8 MB |   25 MB |

## Masks

| Scenario                                |  Result |
| --------------------------------------- | ------: |
| Brush segment, radius 50 px             | 0.03 ms |
| Brush segment, radius 2,000 px          |  2.2 ms |
| Fill a 40,000 × 40,000 px polygon       |  103 ms |
| Memory of that polygon once idle        |  392 KB |
| Memory of 1,000 separate 400 px blobs   |  4.1 MB |
| Undo patch of a 7,200 px long stroke    |   49 KB |
| Undo or redo that stroke                | 0.02 ms |
| Turn a 2,000 px wide mask into polygons | 30.5 ms |

## Interpretation

- **Looking things up barely depends on the count.** Pointer events and culling stay far below a frame at 300K, where a plain loop would already take 3.8 ms each time.
- **Full detail for everything is the worst case, not a frame.** annotix builds only the chunks in view, spreads the work over frames (8 ms each by default), and draws shapes under 3 screen px as dots. That is what keeps a zoomed-out view small.
- **Masks cost what their outline costs.** Tiles filled with one value are stored as that value, so a large area takes little memory and long outlines take more.
