# Playground results

- Date: 2026-12-29
- Browser: headless Chromium 161 at 1600×1000, 60 Hz
- CPU: Apple M1 Pro (10 threads)
- Memory: 16 GB
- Build: production build (`?src=gigapixel`), served by `vite preview`
- Note: Other applications were open during the runs.

## Pan and zoom, 300K annotations

Frame times in ms, the intervals between animation frames.

| Run |   Load | Frames | Median |  p95 |  p99 | Longest |
| --- | -----: | -----: | -----: | ---: | ---: | ------: |
| 1   | 474 ms |    641 |   16.7 | 50.0 | 99.9 |   199.9 |
| 2   | 791 ms |    642 |   16.7 | 33.4 | 50.1 |    83.4 |
| 3   | 788 ms |    626 |   16.7 | 33.4 | 83.3 |   100.0 |
