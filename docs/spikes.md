# Spike results (phase 0)

Results of the six spikes in [plan.md](./plan.md) section 4.2, run on 2026-12-12 on the development PC (Windows 11, Node 26.13.1, Next.js 16.5.1, pwsh 7.6.11 on .NET 10, Edge and Chrome stable). Harness code is in `spikes/`; spike routes live under `src/app/api/spike/` and `src/app/spike/` and only respond when `MEDIA_VIEWER_SPIKES=1`. Both are removed at the end of phase 1.

| Spike | Result | Spec impact |
| --- | --- | --- |
| S1 Folder picker | Pass, with a manual check left | 5.2 updated |
| S2 Native modules and threads in Next.js | Pass | 3.2 updated |
| S3 Range streaming | Pass after fixing a handle leak; seeking works without Content-Length | 12.2 decided and updated |
| S4 Playback support | Pass; two silent failure modes found | 10.8 updated |
| S5 Scan throughput | Pass on SSD (synthetic and real 30,000-file archive); USB drive not tested | 6.7 updated |
| S6 Online-only detection | Pass, with a manual check left | none (confirms 6.7) |

---

## S1 Folder picker

**Script:** `scripts/pick-folder.ps1`. **Harnesses:** `spikes/s1-picker.ts` (launched from a terminal), `spikes/s1-browser.ts` (launched from a page).

Results from the terminal harness (8 runs per round, Cancel and OK posted to the dialog):

| | pwsh 7.6 | Windows PowerShell 5.1 |
| --- | --- | --- |
| Dialog style | Modern (Vista) folder picker | Old tree "Browse For Folder" |
| Spawn to visible dialog, first version | 5.6 to 8.1 s | 1.3 to 2.1 s |
| Spawn to visible dialog, final version | **1.2 to 1.6 s** | 1.2 to 1.8 s |
| Cancel returns `{"status":"cancelled"}` | yes | yes |
| OK returns a non-ASCII path intact (`Ünïcödé фото 写真`) | yes | yes |
| `driveType` for a local folder | `Fixed` | `Fixed` |
| Dialog in the foreground, owner top-most (final version, 8 runs) | 4 of 4 | 4 of 4 |

**Finding: pwsh startup cost.** Traced step by step. The script itself showed the dialog within 0.3 s of starting. The delay was before the script body ran. Measured causes:

| Experiment | Time to script start |
| --- | --- |
| `pwsh -File` script that calls no cmdlets | 0.5 to 0.7 s |
| Same script with one `Test-Path` call | 5.3 s |
| `Add-Type -AssemblyName System.Windows.Forms` | 3.1 to 5.0 s |
| `[Reflection.Assembly]::Load('System.Windows.Forms')` | 0.5 s |

The first cmdlet call makes pwsh search every folder on `PSModulePath`. On this PC that includes a OneDrive-synced Documents folder and SQL Server's module folder. The script now calls no cmdlets at all: it uses .NET for file checks and a small hand-written JSON writer that works in both PowerShell versions.

**Not yet verified:** whether the dialog takes focus when the click comes from the browser. The automated browser harness proved unreliable (window titles, high-DPI click coordinates). In the one clean browser-triggered run (Chrome, pwsh), the dialog appeared above the browser after 1.5 s but did not have keyboard focus. Manual check: start the server with spikes enabled and use `http://127.0.0.1:3210/spike/s1`.

**Not tested:** network drive reported as `Network` (no network share on this PC).

## S2 Native modules and threads in Next.js

**Harness:** `spikes/s2-next.ts` against `next start` (production build).

| Check | Result |
| --- | --- |
| Route module A writes SQLite, route module B reads it through the read pool | Same value read back |
| 1.5 s query on one pool thread; ping and a second query meanwhile | Ping 22 ms, second query 23 ms on the other thread |
| koffi `GetFileAttributesW` in a route | Works |
| Sharp resize to 360 px WebP in a route | Works (libvips 8.18.8) |

**Finding: Turbopack and `worker_threads`.** `new Worker(path.join(process.cwd(), "dist", "read-pool.js"))` fails the production build. Turbopack treats a `Worker` imported from `node:worker_threads` as a bundling entry point and tried to include every project file. Fix: get the constructor at runtime with `process.getBuiltinModule("node:worker_threads").Worker` (`src/server/readPool/pool.ts`).

**Finding: file tracing.** `spawn()` with a runtime path made Turbopack trace the whole project. Fix: `/*turbopackIgnore: true*/` on the call, as its warning suggests.

## S3 Range streaming

**Harness:** `spikes/s3-http.ts` against `next start`, using a 2.2 GB file.

| Check | Result |
| --- | --- |
| `bytes=0-99` | 206, 100 bytes, correct `Content-Range` |
| Range starting past 2 GiB | 206, correct bytes |
| Open-ended and suffix ranges | 206, correct lengths |
| Unsatisfiable range | 416 with `Content-Range: bytes */<size>` |
| Multi-range, malformed | 200 full body |
| 300 random seeks, half aborted early | 300 opened, 300 closed, 0 left open |
| `Content-Length` on 200, 206 and HEAD | **Missing** |

**Finding: Next.js removes `Content-Length`.** `node_modules/next/dist/server/send-response.js` drops `content-length`, `content-encoding` and `transfer-encoding` from every route handler response and sends chunked encoding instead. There is no option to change this. As a result:

- 206 responses still carry `Content-Range` with the total size, which is what browser media players use for seeking.
- HEAD responses cannot report the file size.

### Browser seeking

**Harness:** `spikes/s3-browser.ts`; media from `spikes/make-spike-media.ts`. The test file is a 1.99 GB, 7-minute 1080p H.264 MP4 encoded without `+faststart`, so its index (moov atom) is at the end and the player must range-request the end of the file first. FFmpeg 9.1 (winget `Gyan.FFmpeg`). A 50 GB fixture build was running at the same time, so timings are upper bounds.

| | Edge | Chrome |
| --- | --- | --- |
| Seeks completed (2 rounds × 20) | 40 of 40 | 40 of 40 |
| Seek to frame ready, median / max | 321–324 ms / 1.8 s | 340–363 ms / 1.6 s |
| Playback advances after seeking | yes (1.46 s in 1.5 s) | yes |
| Response statuses | all 206 | all 206 |

**Decision:** seeking works without `Content-Length`, so media stays in Route Handlers and spec 12.2 drops the `Content-Length` requirement.

**Finding: file handle leak on early aborts.** The first browser runs left 7 to 18 file handles open after the browser closed, while the HTTP harness (which aborts after reading) left none. Instrumented each stream: all 9 leaked streams in one run had a request signal that was *already aborted* when the abort listener was attached. The browser cancels range requests constantly while seeking, often while the route is still awaiting `open()` or `stat()`. By the time the listener is added, the event has fired and never fires again. Fix in `src/app/api/spike/s3/media/[name]/route.ts`: check `request.signal.aborted` synchronously after the last `await` and destroy the stream at once. After the fix: 505 handles opened, 505 closed, 34 of them from requests aborted before streaming. Spec 12.2 now requires this check.

**Finding: tsx and `page.evaluate`.** `tsx` compiles harness code with esbuild, which wraps named inner functions in `__name()`; Playwright ships that code to the page, where `__name` is undefined. The harnesses define a no-op `__name` with `page.addInitScript`.

## S4 Playback support

**Harness:** `spikes/s4-playback.ts`, headed Edge and Chrome through Playwright channels (the bundled Chromium has no H.264, and headless runs may lack hardware decoders). 3-second 720p clips from FFmpeg 9.1. "plays" means `canplay` fired, `videoWidth > 0` and `currentTime` advanced past 0.3 s within 1.2 s.

| Clip | Edge | Chrome | `canPlayType` |
| --- | --- | --- | --- |
| H.264 + AAC, MP4 | plays | plays | maybe |
| H.264 + AAC, MOV | plays | plays | **empty** |
| H.264 High 10-bit, MP4 | plays | plays | maybe |
| HEVC (hvc1) + AAC, MOV (iPhone style) | plays | plays | **empty** |
| HEVC (hvc1) + AAC, MP4 | plays | plays | maybe |
| VP9 + Opus, WebM | plays | plays | maybe |
| AV1 + Opus, WebM | plays | plays | maybe |
| AV1 + AAC, MP4 | plays | plays | maybe |
| MPEG-4 Part 2 + MP3, MP4 (older cameras) | **audio only** | **audio only** | maybe |
| ProRes + PCM, MOV (editing exports) | **audio only** | **audio only** | empty |

**Findings:**

- `canPlayType('video/quicktime')` returns an empty string in both browsers, yet H.264 and HEVC MOV files play. Filtering on `canPlayType` would wrongly reject most phone videos. Spec 10.8 now says not to use it.
- MPEG-4 Part 2 and ProRes fail silently: no `error` event, `canplay` fires, `videoWidth` is 0 and the audio track plays. Spec 10.8 now treats `videoWidth === 0` after `loadedmetadata` as "cannot play" and pauses the element.
- HEVC plays here because this PC has hardware HEVC decoding. On PCs without it, HEVC MOV files would fail; that case is covered by the existing error handling and is not used in test E10.

## S5 Scan throughput

**Harness:** `spikes/s5-scan.ts --synthetic`: 30,000 files in the large fixture's nested layout (887 folders), 1-byte files. Scan cost depends on entry counts, not file sizes. Warm file cache (Windows cannot drop it without admin tools).

| Online-only check | First batch committed | Full walk | Files per second |
| --- | --- | --- | --- |
| None | 15 to 26 ms | 1.8 to 2.2 s | 13,800 to 16,400 |
| koffi synchronous call | 31 to 47 ms | 4.0 to 5.2 s | 5,700 to 7,500 |
| koffi async call (worker thread) | 16 to 23 ms | **2.5 to 2.6 s** | 11,700 |

The first batch lands well inside the 300 ms limit in every mode.

**Finding:** `GetFileAttributesW` costs about 100 µs per call, not "microseconds". Called synchronously, it blocks the event loop and runs one file at a time while `fs.stat` runs on the thread pool. koffi's `.async()` call overlaps with `stat` and adds only about 0.5 s per 30,000 files. The scanner must use `getFileAttributesAsync`.

**Real archive.** Rerun on the generated 30,000-file nested archive (`C:\aiwork\lmv-fixtures\large-30000-nested`: 24,000 12 MP JPEGs and 6,000 1080p MP4s, 887 folders, 54.9 GB), two rounds:

| Online-only check | First batch committed | Full walk | Files per second |
| --- | --- | --- | --- |
| None | 15 to 29 ms | 2.1 to 2.7 s | 10,900 to 14,600 |
| koffi synchronous call | 45 to 80 ms | 6.9 to 7.4 s | 4,100 to 4,400 |
| koffi async call | 20 to 27 ms | **3.6 s** | 8,300 |

Same pattern as the synthetic tree, about 1 s slower overall. The async check stays the right choice.

**Not tested:** USB drive (none attached), cold cache.

## S6 Online-only detection

**Harness:** `spikes/s6-onedrive.ts`. Read-only; prints counts only.

| Check | Result |
| --- | --- |
| Files walked in OneDrive | 4,668 in 359 folders, 3.0 s |
| Online-only placeholders found | 224, all with `RECALL_ON_DATA_ACCESS` (none with `OFFLINE`) |
| How Node's `Dirent` reports placeholders | `isFile()` true, `isSymbolicLink()` false for all 224 |
| `REPARSE_POINT` bit visible on placeholders | No (0 files) |
| `fs.stat` on the 3 smallest placeholders | 0 ms each, correct size, non-zero file ID, still online-only afterwards |

This confirms spec 6.7: only the attribute check catches placeholders, and reading metadata does not trigger a download.

**Not verified:** that "Always keep on this device" clears the flag. It changes your OneDrive state, so it is left as a manual check: pin one placeholder in Explorer and rerun the harness.
