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

## 2026-12-13, video formats and sorting by date

The same archive. The version before these two features (commit `1205c1f`) and the new one ran in turn, four rounds of 5 cold starts each. Another copy of the app was open on the PC, so compare the two versions with each other and not with the numbers above.

| P1, picker answer to first thumbnail | Samples | Median of each round | Slowest |
| --- | --- | --- | --- |
| Before | 20 | 882, 794, 814, 824 ms | 1,311 ms |
| New | 20 | 816, 821, 718, 794 ms | 970 ms |

P2 was measured in one round of 50 folders each, which is too few for a verdict: before p50 191 and p95 284 ms, new p50 186 and p95 336 ms. It was missed before and is still missed (T5.5).

Dates (spec 6.8) for 30,000 files on the first visit: ready 165 s after the scan in the running app, which makes previews at the same time, and 63 s without that. 8 s when their dates are known. In date order a page of 100 items takes 4 to 8 ms at any position, and the list of months 82 ms.

Pictures for the seek bar (spec 12.4), one FFmpeg run each, at six places per file:

| File | Time |
| --- | --- |
| 51 format samples, 320 x 180 | median 184 ms, slowest 399 ms |
| H.264 4K MP4, 30 minutes, 9.2 GB | 328 to 386 ms |
| H.264 4K MTS, 20 minutes, 6.3 GB | 410 to 685 ms |
| HEVC 4K MP4, a keyframe every 10 s | 400 to 556 ms |

## 2026-12-15, P2 while a video is saved (plan T7.13)

The same archive and PC. Command: `npm run perf -- <archive> --runs 0 --samples 100 --while-saving` on a production build. After the folders have been visited once, three passes time one click in each of 100 folders, each after a page reload:

| P2, folder click to first full row | Samples | p50 | p95 | Max | Result |
| --- | --- | --- | --- | --- | --- |
| Nothing else running in the session | 100 | 122 ms | 239 ms | 257 ms | **Missed** |
| Viewer held open, a save running | 100 | 135 ms | 253 ms | 854 ms | **Missed** |
| Viewer held open, no save | 100 | 142 ms | 208 ms | 550 ms | **Missed** |

How to read these:

- The second pass saves one of the archive's 1080p clips as WebM (VP9, the slowest format) again and again, so a save runs for nearly the whole pass; 2 saves finished. The third pass keeps the viewer open without saving, which pauses background previews in the same way (spec 10.2), so the difference between those two is the save: p50 about the same, p95 45 ms more, and one folder at 854 ms.
- P2 is missed in all three, as it was before (T5.5).
- The requests of the save come from the script, in the page's session, and not from a second tab: headless Edge draws a tab that is not the newest about once a second. With a second tab open, even a blank one, every folder took 986 to 990 ms.
