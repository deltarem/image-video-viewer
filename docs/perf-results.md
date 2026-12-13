# Performance results

Targets are in spec 14.1. Phase 5 fills in the full matrix; this file starts with the phase 2 gate (plan T2.18).

Reference PC: Intel Core i7-1065G7 (4 cores, 8 threads), 32 GB RAM, Windows 11 (10.0.26300), on mains power. Edge 159, window 1600 x 900.

## 2026-12-12, 30,000 files, nested

Command: `npm run perf -- <archive>` on a production build.

| Target | Samples | p50 | p95 | Max | Limit (p95) | Result |
| --- | --- | --- | --- | --- | --- | --- |
| P1, picker answer to first thumbnail | 20 cold starts | 582 ms | 625 ms | 628 ms | 2,000 ms | Met |
| P2, folder click to first full row | 100 folders | 124 ms | 233 ms | 270 ms | 200 ms | **Missed** (81 of 100 within the limit) |

How to read these:

- **P1** starts each run with an empty app data folder. The Windows file cache is not cleared, and the archive is on the internal SSD. A first visit after a restart, or a slow external drive, will take longer.
- **P2** visits each folder once to fill the thumbnail cache, reloads the page, then times one click per folder. Previews for the rest of the archive are still being made meanwhile, so this is the busy case.

### What was found

| Change | Effect on P2 |
| --- | --- |
| Finished thumbnails load through `<img src>` instead of `fetch` and object URLs | p50 252 to 164 ms (15 and 40 samples) |
| Worker at below-normal priority | p95 337 to 243 ms (60 samples each, interleaved); 241 ms with the worker suspended |

What is left is mostly the server: a Next.js route costs about 10 ms before our code runs, against 2 ms for finding and reading a thumbnail. A screen of 42 thumbnails takes about 300 ms over the browser's 6 connections, and the first row needs 7 of them. Ideas for phase 5: one request for a whole row or screen of thumbnails, or a lighter route for them.

The PC must stay awake: an earlier run overlapped Modern Standby and was thrown away. The script now asks Windows to stay awake while it runs.
