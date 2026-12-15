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

---

## S7 Cutting without encoding (video editing)

For spec 18.11, run on 2026-12-15 with FFmpeg 9.1. **Harness:** `spikes/s7-edit-cuts.ts` (`--keep 7.7-15.2` for other parts, `--absolute` for points in the file's own clock, `--only <name>`).

**Method.** A 20 s 720p source in each of nine containers, H.264 or H.265 with B-frames and a keyframe every 2 s (VP9 for WebM). Every frame shows a different picture, and the sound is a tone that rises by 400 Hz a second. So for every frame and every moment of sound of a result, the harness finds where in the source it came from. "Drift" is the sound's place minus the picture's place in each kept part. Kept: 0 to 3.3, 7.7 to 12.2 and 15.9 to 20 s, so the result has two joins.

**Two kept parts or more.** Drift in the second and third part, in ms:

| Method | MP4, MOV, M4V, 3GP (H.264, AAC) | MKV (H.264) | MKV (H.265) | WebM (VP9, Opus) | MTS, M2TS (H.264, AC-3) |
| --- | --- | --- | --- | --- | --- |
| Encoded: `trim` and `concat` filters, libx264 CRF 18 | 0, 0 | 0, 0 | 0, 0 | 0, 0 | 5, 5 (as in the first part) |
| Copied: one concat list, parts at the times chosen | Picture starts at the keyframe before; 1,776 and 4,408 | Same | Same, and decoding errors | Same | Frames out of order |
| Copied: one concat list, parts starting on keyframes | 92, 180 | 71, 137 | 156, 308, frames out of order | **1, 1** | Frames out of order |
| Copied: each part to a file, then the files joined | 60, 136 | Starts a keyframe early; 172, 300 | Same, and decoding errors | 21, 42 | 111, 225 |

Copied joins are out of sync by 60 to 300 ms per join for H.264 and H.265, and grow with every join. Only VP9 with Opus stays in sync. FFmpeg reports "non monotonically increasing dts" at the joins.

**One kept part** (only the start or end removed). Copying is in sync, 0 to 1 ms, in all nine containers, if the part starts on a keyframe and `inpoint` is set the way each container needs:

- MP4, MOV, M4V, 3GP, MKV, WebM: `inpoint` at the keyframe's display time.
- MTS, M2TS: times count from the file's own start (1.46 s here), and the concat demuxer drops a keyframe whose decoding time is before `inpoint`. The keyframe shown at 9.467 s is decoded at 9.400 s, so `inpoint` 9.399 keeps it and anything from 9.45 loses it. Measured by counting frames for `inpoint` 8.0, 9.0, 9.3 (kept) and 9.45, 9.466, 9.5, 10.0 (next keyframe).
- The MTS rule applied to MP4, MKV and WebM starts them a keyframe early. Seeking with `-ss` before the input started MKV a keyframe early even half a frame after the keyframe.
- The end is one or two frames after `outpoint` (12.23 s for 12.2).

**Speed.** Copying took 0.1 to 0.3 s. Encoding 20 s of 720p took 2.7 to 6.6 s.

**Correction.** The earlier check behind spec 18.6 ("0.3 s, video and sound within 25 ms") compared the lengths of the streams. They match even when the picture starts seconds early, so that check could not see the problem.

**Not tested:** real camera files (all sources here were generated), open GOPs, variable frame rate, files with edit lists.

---

## S8 Encoder settings for exports

For spec 18.5, 18.6 and 18.11, run on 2026-12-15. **Harness:** `spikes/s8-edit-encode.ts quality|ladder|speed`.

**Rough estimates only.** At the user's choice, the sources are generated, not camera footage: "hard" is a zooming fractal full of fine detail with grain like a camera sensor, and "easy" is the test pattern with light grain. Real video should fall between them, but that is unverified. Quality is VMAF against the lossless source (100 = no visible difference; about 93 and up is usually hard to tell apart). Frames are paired by number, because MKV and WebM round times to whole milliseconds and pairing by time put some frames next to their neighbour (the first trial scored 66 for a 46 Mbit/s encode).

**Without a target size** (1080p, 10 s; size in Mbit/s, speed in frames per second):

| Encoder and setting | Hard: size, VMAF | Easy: size, VMAF | Speed |
| --- | --- | --- | --- |
| libx264 CRF 18 medium (spec default) | 46.0, 97.3 | 13.1, 98.3 | 7 to 11 |
| h264_qsv quality 18 medium | 51.2, 94.7 | 11.3, 97.5 | 50 to 55 |
| h264_qsv quality 21 medium | 47.3, 95.3 | 10.4, 98.0 | 58 to 68 |
| h264_qsv quality 24 medium | 27.7, 92.1 | 7.2, 96.4 | 53 to 70 |
| h264_qsv quality 27 medium | 15.0, 87.5 | 5.0, 94.8 | 66 to 69 |
| libx265 CRF 22 medium (spec default) | 18.0, 93.3 | 7.9, 96.7 | 7 to 12 |
| hevc_qsv quality 20 medium | 31.0, 94.1 | 12.6, 98.8 | 48 to 60 |
| hevc_qsv quality 24 medium | 15.7, 88.2 | 8.6, 97.9 | 47 to 64 |
| hevc_qsv quality 28 medium | 9.7, 81.3 | 5.7, 96.1 | 40 to 61 |
| libvpx-vp9 CRF 31, `good`, `cpu-used 2` | 23.2, 96.2 | 7.6, 98.0 | 3.4 to 3.9 |

- Quick Sync H.264 at quality 21 matches libx264 CRF 18 on the easy source (98.0 against 98.3, smaller) and is 2 points lower on the hard one at the same size. It is 5 to 8 times faster. Quality 18 is no better than 21.
- libx265 CRF 22 scores 1.6 to 4 points below libx264 CRF 18. Lower CRF values were not tried.
- VP9 at `cpu-used 2` runs at under 4 frames per second at 1080p: about 4 hours for 30 minutes of video.

**Resolution for a target size** (two-pass libx264 medium, 1080p source, 6 s; VMAF after scaling back to 1080p; bits per pixel per frame in brackets; best of each row in bold):

| Bitrate | Source | 1080p | 720p | 540p | 360p |
| --- | --- | --- | --- | --- | --- |
| 1,244 kbit/s | Hard | 17.5 (0.020) | **63.5** (0.045) | 61.2 (0.080) | 53.7 (0.18) |
| | Easy | 81.7 | **83.0** | 80.8 | 72.0 |
| 2,177 kbit/s | Hard | 65.6 (0.035) | **69.6** (0.079) | 66.3 (0.14) | 58.2 (0.32) |
| | Easy | **90.3** | 85.6 | 82.6 | 73.4 |
| 3,110 kbit/s | Hard | 71.6 (0.050) | **73.0** (0.11) | 69.0 (0.20) | 60.1 (0.45) |
| | Easy | **92.7** | 86.5 | 83.5 | 73.8 |
| 4,977 kbit/s | Hard | **79.0** (0.080) | 77.3 (0.18) | 71.9 (0.32) | 61.4 (0.72) |
| | Easy | **95.0** | 87.9 | 84.2 | 74.1 |

- The lower resolution wins below about 0.065 bits per pixel on the hard source and below about 0.025 on the easy one.
- Rule of spec 18.5 (highest resolution that keeps at least the threshold), summed loss against the best choice over these 8 rows: threshold 0.05 loses 10.6 VMAF points, 0.04 loses 6.1, 0.035 and 0.03 lose 5.4. Suggested threshold for H.264: **0.035**. H.265 and VP9 were not measured.

**4K speed** (hard source, 3840 x 2160, 6 s; 30-minute figure worked out from the speed):

| Encoder | Frames per second | 30 minutes of 4K at 30 fps |
| --- | --- | --- |
| libx264 two-pass medium, 20 Mbit/s | 3.7 | about 4 hours |
| libx264 CRF 18 medium | 2.1 | about 7 hours |
| libx265 two-pass medium, 20 Mbit/s | 1.6 | about 9.5 hours |
| h264_qsv quality 21 medium | 14.9 | about 1 hour |
| hevc_qsv quality 24 medium | 15.2 | about 1 hour |

The grainy fractal is close to the worst case, so real footage should be faster, but that is unverified. Faster x264 presets were not measured.

---

## S9 Preview jumps over removed sections

For spec 18.4, run on 2026-12-15 in Edge and Chrome against a build of the app. **Harness:** `spikes/s9-preview.spec.ts` (`npx playwright test --config spikes/s9-preview.config.ts`, after `npm run build`).

**Method.** Two generated 90 s 720p videos in the viewer: an H.264 MP4 that plays as it is, and an MPEG-2 file that is converted while it plays (12.3). Playback starts 3 s before a removed section, and the page jumps to its end once it notices the section. Two ways to notice it: `requestVideoFrameCallback` (every frame) and `timeupdate` (about 4 times a second). Measured: frames shown from the removed section, and the time from the jump to the first frame after it.

| Video | Removed | Noticed by | Frames shown from it | Picture still after the jump |
| --- | --- | --- | --- | --- |
| Original | 12 to 14 s | Each frame | 1 | 18 ms |
| | | `timeupdate` | 4 | 6 to 8 ms |
| | 30 to 70 s | Each frame | 1 | 34 ms |
| | | `timeupdate` | 5 | 13 to 18 ms |
| Converted | 12 to 14 s (segments already made) | Each frame | 2 | 51 to 53 ms |
| | | `timeupdate` | 5 to 6 | 39 to 41 ms |
| | 30 to 70 s (conversion starts again) | Each frame | 2 | 651 to 734 ms |
| | | `timeupdate` | 5 to 6 | 726 to 829 ms |

Edge and Chrome gave the same results within the ranges shown.

- `requestVideoFrameCallback` shows 1 or 2 frames of the removed part, `timeupdate` 4 to 6 (about 0.15 s). The one frame left is the frame that triggers the jump. Jumping when the next frame would be inside the section should remove it; not tried.
- A jump in a converted video that starts the conversion again stops the picture for about 0.7 to 0.8 s. A jump to segments already made costs about 50 ms.

**Not tested:** real footage, 4K converted video, a busy PC, short sections in a row.

**H.265 and VP9 settings** (`tune`, same sources and method, 1080p, 10 s; size in Mbit/s):

| Encoder and setting | Hard: size, VMAF | Easy: size, VMAF | Speed (fps) |
| --- | --- | --- | --- |
| libx264 CRF 18 medium (reference) | 46.0, 97.3 | 13.1, 98.3 | 9.7 to 11.6 |
| libx265 CRF 18 medium | 32.1, 97.2 | 11.1, 98.1 | 5.4 to 10.3 |
| libx265 CRF 20 medium | 22.6, 95.5 | 9.4, 97.5 | 8.0 to 10.3 |
| libx265 CRF 22 medium | 18.0, 93.3 | 7.9, 96.7 | 8.0 to 11.8 |
| libvpx-vp9 CRF 31, `cpu-used 3` | 23.4, 96.1 | 7.8, 97.7 | 4.7 to 4.9 |
| libvpx-vp9 CRF 31, `cpu-used 4` | 23.4, 96.0 | 7.9, 97.7 | 5.7 to 8.7 |
| libvpx-vp9 CRF 31, `cpu-used 5` | 23.3, 96.2 | 8.0, 97.8 | 3.4 to 5.1 |
| libvpx-vp9 CRF 28, `cpu-used 4` | 27.1, 97.2 | 9.2, 98.3 | 5.3 to 9.5 |

- libx265 CRF 18 matches libx264 CRF 18 (within 0.2 points) at 70 to 85 % of the size.
- libvpx-vp9 CRF 28 at `cpu-used 4` matches it too (within 0.1 points) at 59 to 71 % of the size. `cpu-used 4` is about twice as fast as 2 with the same quality.
- `cpu-used 5` was slower than 4. Repeated twice on a 5 s easy source: `cpu-used 2` 3.6 to 3.7 fps, 4 7.6 to 7.9, 5 4.4 to 4.6, libx264 CRF 18 11.1 to 11.8. The cause was not looked into.
- Speeds vary by about a third between runs (libx264 CRF 18 on the hard source: 7.2 in the first run, 9.7 in this one).
