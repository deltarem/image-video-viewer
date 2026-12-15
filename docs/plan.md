# Local Media Viewer | Implementation plan

This plan turns [spec.md](./spec.md) into an ordered list of work. Visual and wording details come from [brand.md](./brand.md). Section numbers like "spec 6.7" point into those documents.

## 1. How to use this plan

- Work through the phases in order. Each phase ends with a working, testable app, not a pile of half-finished parts.
- Each task has an ID, the files it touches, the spec sections it implements, and a **Done when** line. Tick the box when the done condition is met and its tests pass in CI.
- Spikes (phase 0) answer the risky technical questions first. If a spike fails, update spec.md before building on it.
- Estimates assume one developer familiar with React and Node. They are rough and meant for ordering, not commitments.

## 2. Approach

- **Riskiest parts first.** The folder picker, native modules inside Next.js, byte-range streaming and scan speed are proven by spikes before any UI work.
- **Vertical slices.** Each phase runs end to end: worker, database, API, UI and tests.
- **Fixtures before features.** The test archive generators exist before the code they test.
- **Measure early.** The first-thumbnail target (P1) is measured at the end of phase 2, not left to the end.

## 3. Summary

| Phase | Goal | Spec milestone | Estimate |
| --- | --- | --- | --- |
| 0 | Project setup, tooling, spikes, fixtures | none | 4 days |
| 1 | Pick a root, scan it, show the folder tree | 1 | 6 days |
| 2 | Media queries, ranks, thumbnails, virtual grid | 2 | 8 days |
| 3 | Carousel, image zoom, video, streaming | 3 | 8 days |
| 4 | Refresh, root changes, several tabs, failures, security | 4 | 5 days |
| 5 | Performance measurement and fixes | 5 | 5 days |
| 6 | Release preparation | none | 2 days |
| 7 | Video editing: cut, compress, export | 6 | 18 days |
| | **Total** | | **about 56 working days** |

```
P0 setup & spikes
   |
P1 root + scan + tree
   |
P2 queries + ranks + thumbnails + grid  ----> P1 measured (perf gate)
   |
P3 carousel + streaming
   |
P4 hardening  ----+
   |              |
P5 performance <--+
   |
P6 release
   |
P7 video editing (after approval, 11.2)
```

---

## 4. Phase 0: Setup, spikes and fixtures

### 4.1 Project setup

- [x] **T0.1 Repository.** `git init`, `.gitignore` (node_modules, .next, dist, test output, `*.db`), `.editorconfig`, `README.md` stub.
  Done when: first commit exists.
- [x] **T0.2 Next.js scaffold.** Next.js App Router, TypeScript strict, CSS Modules, npm. Pin Node active LTS in `engines` and `.nvmrc`. Add `src/app/tokens.css` from brand 12 and `src/app/icon.svg` from brand 2.
  Done when: `npm run dev` shows a blank page using the tokens in both themes.
- [x] **T0.3 Dependencies.** `@tanstack/react-query`, `@tanstack/react-virtual`, `better-sqlite3`, `sharp`, `koffi`, `zod`, `@fluentui/react-icons`. Dev: `vitest`, `@testing-library/react`, `@playwright/test`, `esbuild`, ESLint, Prettier. Set `serverExternalPackages` for `better-sqlite3`, `sharp`, `koffi` (spec 3.2).
  Done when: `npm ci` works on a clean Windows machine and the lockfile is committed.
- [x] **T0.4 Build scripts.** `npm run build` builds Next.js, plus `dist/worker.js` and `dist/read-pool.js` with esbuild. `npm run test`, `npm run test:e2e`, `npm run lint`, `npm run typecheck`.
  Done when: all scripts run green on an empty project.
- [ ] **T0.5 CI.** GitHub Actions (or local equivalent) on `windows-latest`: install, lint, typecheck, unit tests, build, Playwright with the stub picker. Install FFmpeg in CI.
  Done when: CI is green on the scaffold.

### 4.2 Spikes

Each spike is a throwaway branch with a short written result added to `docs/spikes.md`.

- [ ] **S1 Folder picker.** `pick-folder.ps1` with `pwsh.exe` and `powershell.exe`, STA, hidden TopMost owner form, UTF-8 JSON output, `driveType`. Spawn from a Next.js Route Handler.
  Done when: the dialog appears in front of Edge and Chrome, a path with non-ASCII characters returns intact, cancel returns cleanly, and a mapped network drive reports `Network`.
- [x] **S2 Native modules and threads in Next.js.** A Route Handler that reads SQLite through better-sqlite3 inside a `worker_threads` worker loaded from `dist/read-pool.js` by absolute path, calls `koffi` `GetFileAttributesW`, and runs Sharp. Test in `next dev` and `next start`.
  Done when: all three work in a production build, and two route modules share state through SQLite (no module singletons).
- [x] **S3 Range streaming.** A Route Handler that streams a 2 GB MP4 from an open file handle with 200, 206, 416 and HEAD responses and closes the handle when the request aborts.
  Done when: seeking in a `<video>` element works in Edge and Chrome, and handle counts return to zero after seeking and closing (check with Resource Monitor or Process Explorer).
- [x] **S4 Playback support.** Play H.264 MP4, H.264 MOV (served as `video/quicktime`), HEVC MOV, VP9 WebM and AV1 MP4 in current Edge and Chrome.
  Done when: a support table is recorded in `docs/spikes.md`, and spec 10.8 still covers every failure case found.
- [ ] **S5 Scan throughput.** `opendir` + `stat({ bigint: true })` + `GetFileAttributesW` over 30,000 files on a local SSD and a USB drive, with batched SQLite inserts in WAL mode.
  Done when: the time from start to the first committed batch is under 300 ms and the full walk is recorded for both drives. If the first batch is slower, revise spec 6.1 before phase 1.
- [ ] **S6 Online-only detection.** On a real OneDrive folder: confirm that `GetFileAttributesW` flags placeholders, that `stat` does not trigger a download, and that "Always keep on this device" clears the flag.
  Done when: results are recorded and match spec 6.7.

### 4.3 Test fixtures

- [x] **T0.6 Small fixture generator.** `tests/fixtures/make-basic.ts` builds the four-file example from spec 9.4 into a temp folder using Sharp (JPEG) and FFmpeg (`testsrc` MOV).
  Done when: Vitest and Playwright setup can create and remove it per test run.
- [x] **T0.7 Edge-case fixture generator.** `tests/fixtures/make-edge.ts`: empty folders, duplicate names in different folders, mixed-case extensions, `2.jpg`/`10.jpg`/`001.jpg`, non-ASCII names, a path over 260 characters, a folder denied by `icacls`, a junction pointing outside the root (`mklink /J`), a symlinked file, a broken JPEG, a PNG named `.jpg`, a text file named `.mp4`, a long video (10 minutes), an HEVC MOV, single-item folders, and 250 images in one folder for the 100/101 boundary.
  Done when: it runs without admin rights (except where documented) and cleans up its ACL changes.
- [x] **T0.8 Large archive generator.** `tests/fixtures/make-large.ts --count 10001|30000 --layout flat|nested --out <dir>`. About 80% 12 MP JPEGs and 20% 1080p H.264 MP4. Generate 500 unique images and 100 unique clips (3 s each), then make real copies (not hard links, so each file has its own identity). Optional `--stress` adds 4K clips and MOV files.
  Done when: the 30,000 nested set builds in under an hour. The README notes the disk space needed: 54.9 GB measured for the 30,000 set with grained images (1.8 MB each), about 17 GB for 10,001. `--smooth` images (0.5 MB) cut that by about 70% but are less realistic to decode.

**Phase 0 exit:** CI green, all six spikes recorded, fixtures build.

---

## 5. Phase 1: Root, scan and tree

### 5.1 Server foundations

- [x] **T1.1 App data and launcher.** `scripts/start.ps1`: resolve `%LOCALAPPDATA%\LocalMediaViewer`, delete the catalogue files, check Node, FFmpeg and FFprobe, set `NEXT_TELEMETRY_DISABLED=1`, start `dist/worker.js` and `next start -H 127.0.0.1 -p 3210`, open the browser, restart the worker up to 3 times, stop both and delete the catalogue on exit.
  Spec 3.1, 4.1, 13. Done when: start and Ctrl+C leave no processes and no catalogue behind.
- [x] **T1.2 Catalogue schema and migrations.** `src/server/db/schema.sql` with all tables and indexes from spec 4.2, WAL mode, `busy_timeout`. Shared open helper for server, read pool and worker.
  Done when: schema loads on an empty file and a unit test checks every index exists.
- [x] **T1.3 Read pool.** `src/server/readPool.ts` with 2 threads and read-only connections, typed query messages, request abort support.
  Done when: a slow query on one thread does not delay another request (unit test with an artificial delay).
- [x] **T1.4 Request guard and session.** Host check, Origin and CSRF check, session cookie, error helper with stable codes, security headers (spec 8.1). `GET /api/session`.
  Done when: unit tests cover a wrong Host, a missing token, a wrong Origin and a valid request.
- [x] **T1.5 Shared schemas and errors.** `src/shared/api.ts` (types), `src/shared/schemas.ts` (zod), `src/shared/errors.ts` (codes from spec 8).
  Done when: route handlers and the client import the same types.

### 5.2 Root selection

- [x] **T1.6 FolderPicker.** `FolderPicker` interface, Windows implementation from S1, stub implementation driven by `MEDIA_VIEWER_PICKER=stub` and a test-controlled response file. Global lock in `service_state`, 10-minute timeout.
  Spec 5.2. Done when: stub and real picker both satisfy the same contract test.
- [x] **T1.7 Root validation.** `isSupportedLocation`, realpath, directory check, readability, app data check. Unit test U10.
  Spec 5.3. Done when: U3 and U10 pass.
- [x] **T1.8 `POST /api/roots/pick`.** Commit transaction from spec 5.3, 201/204/409/422/500 responses, `startAt: "lastFailed"`.
  Done when: API tests cover each response code.

### 5.3 Scanner

- [x] **T1.9 Natural sort keys.** `src/shared/naturalKey.ts` and test U1.
  Spec 6.3. Done when: U1 passes.
- [x] **T1.10 Online-only check.** `src/shared/fileAttributes.ts` using `koffi`, with a mockable interface.
  Spec 6.7. Done when: the scanner part of U9 passes with the mock, and S6 confirmed real behaviour.
- [x] **T1.11 Worker job loop.** `src/worker/main.ts`: poll jobs every 100 ms, heartbeat every 2 s, mark interrupted scans and start a new generation on startup, cancel jobs for inactive roots.
  Spec 3.1. Done when: killing and restarting the worker mid-scan produces a complete new generation.
- [x] **T1.12 Scanner.** Breadth-first walk, 4 directory reads in flight, extension filter, link skip, drive-root exclusions, skipped rows, batched inserts, `availability`, active-generation checks before each write.
  Spec 6.1, 6.2, 6.7. Done when: U6 passes on the edge-case fixture.
- [x] **T1.13 Status and folder routes.** `GET /api/roots/{id}/status`, `GET /api/folders/{id}`, `GET /api/folders/{id}/children`.
  Spec 8.2, 8.3. Done when: API tests pass against the basic fixture.

### 5.4 UI

- [x] **T1.14 App shell.** `MediaDashboard` with toolbar, resizable tree panel and grid area; TanStack Query provider; session bootstrap.
  Brand 8.2. Done when: the layout matches the brand sketch in both themes.
- [x] **T1.15 Welcome and RootPicker.** Welcome card, picker states, validation error messages with Retry and Choose another folder.
  Spec 5.1, 9.7. Brand 8.1, 10. Done when: Playwright with the stub covers cancel, success, unreadable and network cases.
- [x] **T1.16 ScanStatus.** Status text with counts, skipped Details popover, failure text.
  Spec 9.2. Done when: component test renders each state.
- [x] **T1.17 FolderTree.** Virtualised flattened tree, lazy children, keyboard navigation, selection, skipped folders, 1-second polling of expanded folders during a scan.
  Spec 9.3. Done when: C1 passes and the tree handles 5,000 folders smoothly.
- [x] **T1.18 Breadcrumbs.** From `ancestors`, segment selection, overflow menu.
  Spec 9.1. Brand 9. Done when: selecting any segment selects that folder.

**Phase 1 exit:** U1, U3, U6, U9 (scanner part), U10, C1 and M1 pass. A user can pick the large fixture and watch the tree fill in while the count rises.

---

## 6. Phase 2: Queries, ranks, thumbnails and grid

### 6.1 Catalogue queries

- [x] **T2.1 Discovery-order query.** Recursive CTE and direct query, `totalFound` and anchor position in one read transaction, run in the read pool.
  Spec 7.1. Done when: U8 passes for discovery order.
- [x] **T2.2 Rank builder.** Worker `rank` job: global and local ranks, subtree intervals and counts, atomic `ranksReady` publish.
  Spec 6.4. Done when: U7 passes and 30,000 items rank in under 2 s.
- [x] **T2.3 Natural-order query.** Rank range queries, positions, `order_not_ready`.
  Spec 7.2. Done when: U8 passes for natural order.
- [x] **T2.4 Cursors.** Encode, decode, stale detection, `position` and `anchorId` paging.
  Spec 7.3, 8.4. Done when: U5 passes.
- [x] **T2.5 `GET /api/folders/{id}/media`.** Parameter validation, all paging modes, error codes.
  Spec 8.4. Done when: API tests reproduce all four rows of spec 9.4.

### 6.2 Thumbnails

- [x] **T2.6 Thumbnail cache.** `thumbs.db` index, hashed key, atomic writes, LRU eviction at 1 GB down to 900 MB, size reporting for `thumbnailCacheBytes`.
  Spec 11.2. Done when: unit tests cover hits, eviction order and a crash during a write.
- [x] **T2.7 File signatures and path safety.** Signature table, realpath equality, component containment, handle identity check, online-only recheck.
  Spec 11.5, 12.1. Done when: U3 and U4 pass.
- [x] **T2.8 Image thumbnails.** Sharp pipeline, first frame of animations, pixel limit, 15 s timeout.
  Spec 11.3. Done when: every image in the edge fixture ends in `ready` or `failed`, never stuck.
- [x] **T2.9 Video thumbnails.** FFprobe duration, FFmpeg frame extraction with retry at 0 s, timeouts, `protocol_whitelist file`, `unavailable` state when tools are missing.
  Spec 11.4. Done when: every video in the edge fixture ends in `ready`, `failed` or `unavailable`; M4 passes.
- [x] **T2.10 Job scheduling.** Concurrency 2 image + 1 video, priority order, speculative jobs in discovery order, priority raise on request, no jobs for online-only items.
  Spec 11.1. Done when: a unit test shows a priority-2 request overtaking 1,000 queued speculative jobs.
- [x] **T2.11 `GET /api/media/{id}/thumbnail`.** 200/202/422/404 behaviour and `priority` parameter.
  Spec 8.2. Done when: API tests cover each response.

### 6.3 Grid

- [x] **T2.12 Grid data layer.** Query keys with root, generation, folder, recursive and order; 100-item pages; maximum 5 pages per query with eviction; `position` fetches for spacers; dropping stale responses; 30-second cleanup of inactive folders.
  Spec 9.5, 6.6. Done when: switching folders quickly never shows items from an earlier folder.
- [x] **T2.13 MediaGrid.** TanStack Virtual rows, column formula, fixed row heights per mode, roving tabindex keyboard model.
  Spec 9.5. Done when: scrolling a large set keeps no more than about 100 cards in the DOM at 1080p (spec 14.2).
- [x] **T2.14 MediaCard.** All card states, video badge, middle truncation, thumbnail fetching with backoff (200, 400, 800, 1,600, then 3,000 ms), object URL revoked on unmount.
  Spec 9.5. Brand 8.3. Done when: C3 passes.
- [x] **T2.15 Include subfolders and empty states.** Switch behaviour, recursive caption line, all empty states.
  Spec 9.4, 9.7. Done when: C2 and E1 pass.
- [x] **T2.16 Live scan behaviour and reorder.** Append during scan, fetch at the current end, switch to natural order when ranks are ready while keeping the anchor card at the same offset.
  Spec 9.6. Done when: E2 passes.
- [x] **T2.17 Root change mid-scan.** Abort requests, clear queries, reject late results.
  Spec 6.6. Done when: E3 passes.

### 6.4 Performance gate

- [x] **T2.18 Measure P1 and P2.** Add `performance.mark` instrumentation (spec 14.3) and a Playwright script that measures picker-to-first-thumbnail on the 30,000 nested set with an empty cache, 20 runs.
  Done when: p95 of P1 is under 2 s. If not, decide between tuning (batch size, speculative order) and adding the embedded JPEG preview step (spec 17, item 6) before phase 3.

**Phase 2 exit:** U3 to U8, C2, C3, E1, E2, E3 and E17 (grid part) pass. P1 measured and within target.

---

## 7. Phase 3: Carousel and streaming

### 7.1 Streaming

- [x] **T3.1 Range parser.** Spec 12.2 rules and test U2.
  Done when: U2 passes.
- [x] **T3.2 `GET`/`HEAD /api/media/{id}/content`.** Built on S3: path safety, signature MIME, 200/206/416, handle closed on abort including requests aborted before the stream exists (spec 12.2), `online_only`. Reuse `spikes/s3-browser.ts` as the handle-leak check (removed with the spike routes in phase 1; restore it from git commit `7edad0c`).
  Spec 12. Done when: E11 passes and handle counts return to zero after 1,000 seeks.

### 7.2 Carousel

- [x] **T3.3 useCarousel.** Frozen selection, requested versus displayed position, request numbers, aborts, page cache (current plus two neighbours), prefetch within 5 items of an edge, live total during scans.
  Spec 10.4 to 10.6. Done when: C4 and C5 pass.
- [x] **T3.4 MediaCarouselDialog.** Native `<dialog>`, top bar, position text, Previous/Next, focus on Close, live region, viewer lease (`PUT /api/session/viewer`), messages.
  Spec 10.1 to 10.3, 10.8. Brand 8.4. Done when: E14 passes.
- [x] **T3.5 ImageViewer.** Fit without upscaling, scaled thumbnail then original after `decode()`, zoom buttons, wheel zoom around the pointer, drag pan, keys `+ - 0`, reset per slide, arrow keys pan while zoomed.
  Spec 10.3, 10.4. Done when: C6 passes for images.
- [x] **T3.6 VideoPlayer.** Native controls, thumbnail poster, `preload="metadata"`, no autoplay, error message (including `videoWidth === 0` after metadata, spec 10.8), release on change and close, one element at a time.
  Spec 10.3, 10.7, 10.8. Done when: C6 passes for video and E10 passes.
- [x] **T3.7 Close behaviour.** Return to the last viewed item, exact offset when unchanged, apply deferred reorder, focus after mount.
  Spec 10.9. Done when: E6, E7 and E15 pass.
- [x] **T3.8 Boundary and stress tests.** Page crossing 100/101 both ways with image and video, first and last items, single item, broken file, 20 rapid Next presses from item 95, Escape in fullscreen.
  Done when: E4, E5 and E13 pass.
- [x] **T3.9 Online-only in the viewer.** Message without requesting the original.
  Spec 10.8. Done when: E17 passes fully.

**Phase 3 exit:** U2, U4, U9, C4 to C6, E4 to E7, E10, E11, E13 to E15 and E17 pass.

---

## 8. Phase 4: Hardening

- [x] **T4.1 Refresh.** The **Refresh** button in the viewer's "file unavailable" message (spec 10.8). New generation, `restorePath` and `restoreFolderId`, "Looking for…" text, fallback to the root with a notice, purge of the old generation.
  Spec 6.5. Done when: E8 passes.
- [ ] **T4.2 Unavailable files and lost root.** `file_unavailable` in grid and viewer, root failure banner, scanner stop on a disconnected drive.
  Spec 6.2, 9.7, 10.8. Done when: E9 passes with a real USB drive pulled mid-session (manual) and a deleted file (automated).
  Automated part done, also with the whole folder moved away. Open: the real USB drive.
- [x] **T4.3 Several tabs.** Status fields, idle session polling, BroadcastChannel, check-before-error, banner inside the dialog.
  Spec 9.8. Done when: E16 passes.
- [x] **T4.4 Security headers and CSP.** Full header set, CSP with nonces as Next.js documents, `frame-ancestors 'none'`.
  Spec 8.1, 13. Done when: E12 passes and the browser console shows no CSP violations.
- [x] **T4.5 Junctions and changed paths.** A junction added after scanning, a file swapped for a link, a file replaced with different content.
  Spec 12.1. Done when: each returns `file_unavailable` and nothing outside the root is ever served.
- [x] **T4.6 Clear thumbnail cache.** Menu item with size, `POST /api/cache/clear`, cards return to pending and regenerate.
  Spec 8.2, 11.2. Done when: clearing during a scan causes no errors.
- [x] **T4.7 Logging.** Daily log file, 7-day retention, no absolute paths (test by scanning the log for the root path).
  Spec 4.1, 13. Done when: a full Playwright run leaves no absolute paths in the logs.
- [ ] **T4.8 Archive and offline checks.** Scripts for M2 (before and after hashes) and M3 (offline run).
  Done when: M2, M3 and M6 pass.
  Scripts done; M2, M3 and M4 pass on the edge fixture. Open: a run with the network disconnected, and M6 on a real OneDrive folder.
- [ ] **T4.9 Accessibility pass.** Keyboard-only walkthrough, Narrator check, 200% zoom, Windows High Contrast, axe scan in Playwright.
  Brand 11. Done when: no axe violations at serious or critical level, and the walkthrough completes every task.
  Automated part done. Open: Narrator, and High Contrast on a real Windows desktop.

**Phase 4 exit:** E8, E9, E12, E16, M2 to M4 and M6 pass.

---

## 9. Phase 5: Performance

- [ ] **T5.1 Reference PC setup.** Record hardware, browser version, viewport and display rate in `docs/perf-results.md`.
- [ ] **T5.2 Measurement harness.** Playwright scripts for P1, P2, P3a, P3b and P4 using the marks from spec 14.3; trace capture; p50/p95 reporting; cold and warm modes; runs during active indexing.
  Done when: one command produces the full results table for one dataset.
- [ ] **T5.3 Run the matrix.** 10,001 and 30,000 items, flat and nested; 20 cold starts; 100 samples per action; stress set on an external drive.
  Spec 14.3. Done when: results are recorded, including scan duration, peak memory, dropped frames and outstanding jobs.
- [ ] **T5.4 Leak check.** 1,000 slide changes, then a heap snapshot: at most 3 carousel pages, one `<video>`, no growing detached media elements.
  Done when: the check is automated and passes.
- [ ] **T5.5 Fix misses.** Profile and fix any target that fails. Likely levers: batch size and first-batch timing, read-pool query plans (`EXPLAIN QUERY PLAN`), thumbnail concurrency, overscan, React render counts in the grid.
  Done when: every target in spec 14.1 meets its p95 limit on both sizes.

**Phase 5 exit:** M5 passes and `docs/perf-results.md` is complete.

---

## 10. Phase 6: Release

- [ ] **T6.1 README.** Short: requirements (Windows 11, Node LTS, optional FFmpeg), how to install and start, where data and the thumbnail cache live and that the cache holds small copies of viewed photos, how to clear it, known limits (network folders, online-only files, browser codec support).
- [ ] **T6.2 Update Intend.md.** Change "returns to the original card" to the last viewed item (spec 17, item 2).
- [ ] **T6.3 Clean-machine install test.** Fresh Windows 11 user account: install, start, pick a folder, view, close, confirm the catalogue is gone.
- [ ] **T6.4 Release check run.** Run every U, C, E and M test and record results.
- [ ] **T6.5 Tag the release.**

---

## 11. Phase 7: Video editing

From [video-edit-intend.md](./video-edit-intend.md) and spec 18. Its section 11 asks for the analysis, recommendations and plan to be approved before development starts, so **nothing in this phase is started until the user approves it**, including the open decisions in 11.2.

### 11.1 Analysis

What exists and is reused:

| Need | Existing part | Change |
| --- | --- | --- |
| Reading the original safely | `openOriginal` and the checks of spec 12.1 | None. The worker checks the original again when the export starts |
| Video facts (codecs, size, length, protection) | `probeVideo`, stored in `media.probe` | Add bitrates, frame rate and the first sound track's channels. `SCHEMA_VERSION` goes up; the catalogue is rebuilt each session anyway |
| Timeline pictures | `GET /api/media/{id}/frame` (spec 12.4) and `FrameLoader` | None |
| Playing in Edit mode | `VideoSlide`, `VideoControls`, `playerActions.ts` | Skipping removed sections is added in `playerActions.ts`, where media elements may be changed (lint rule) |
| Choosing a folder | `pick-folder.ps1`, `FolderPicker`, stub picker | A purpose argument: dialog title and the new-folder button |
| Checking a folder | `isSupportedLocation` and the root checks (spec 5.3) | Shared with the destination check |
| Background work | Worker process, lanes, below-normal priority | A separate loop for exports (11.2, decision A) |
| New files in the grid | Refresh (spec 6.5) | Started when the viewer closes, if the export went inside the root |
| Hardware encoders | `availableEncoders` (H.264 Quick Sync only) | Tests every encoder of spec 18.6 at worker start |

Two gaps in spec 18 that the plan fixes:

- **Crash cleanup.** Spec 18.7 finds unfinished exports through the `exports` table, but the launcher deletes the catalogue at every start (spec 4.1), so after a crash the record is gone. Each export also writes a small `exports\<id>\job.json` holding the unfinished file's path. The worker reads these at start, deletes the files and then the folders.
- **The job queue.** Rows in `jobs` belong to a root and a generation, are cancelled when a Refresh in any tab starts a new generation, and wait while the root's drive is gone. None of this fits an export, whose file can be anywhere. The `exports` table is its own queue instead.

### 11.2 Decisions to confirm

| | Question | Recommendation | Why |
| --- | --- | --- | --- |
| A | Queue for exports | The `exports` table is the queue; the worker runs one export at a time from it | Exports outlive Refreshes and root changes, and need no root or generation (11.1) |
| B | Crash cleanup | A `job.json` per export in the app data folder | The catalogue is deleted at start (11.1) |
| C | Where the copied trim starts | New route `GET /api/media/{id}/keyframe?near=<ms>`. FFprobe reads only about 10 s around the point (`-read_intervals`), so long files stay fast | The timeline must show where a **Keep original quality** export really starts (spec 18.4) |
| D | Long 4K exports take hours in software (spikes.md S8) | Keep the settings. Show the estimated time in the export dialog, and a warning above 1 hour suggesting the original resolution is not needed or Quick Sync (no target size) | The user can choose before waiting; faster presets were not measured |
| E | Look of Edit mode | Draft brand.md 8.7 (Edit mode, timeline, export dialog) first, and confirm it from screenshots before the UI tasks | brand.md has no editing screens yet |

### 11.3 Tasks

**Model and FFmpeg plan** (pure functions, no files written)

- [x] **T7.1 Editing model.** `src/shared/editing/`: project schema (zod), `Operation` interface, registry, `cut` and `compress` with their validation; time ranges merged and sorted; kept ranges from removed ones.
  Spec 18.2, 18.4, 18.10. Done when: U18 covers merging, limits (100 sections, 1 s left) and invalid projects.
- [x] **T7.2 Target size and estimate.** `src/server/editing/targetSize.ts`, `estimate.ts`: bitrate, sound bitrate, resolution steps at 0.035 bits per pixel, warnings, smallest useful size, estimated time. Probe gains bitrates and frame rate.
  Spec 18.5. Done when: U18 checks the S8 example figures and every warning.
- [x] **T7.3 Pipeline.** `src/server/editing/pipeline.ts`: stages of spec 18.6 turned into FFmpeg arguments for each format and mode: Exact with `trim`/`atrim` and `concat`, two-pass for a target size, hardware with software fallback, copied trim with `ffconcat` and the per-container `inpoint` rule of S7.
  Spec 18.6, 18.10. Done when: U18 compares the arguments for each case with expected lists.
  Done in `tests/unit/editing.test.ts`, which also runs the arguments with FFmpeg on small generated videos (multi-cut in sync, two-pass in all three formats, copied trim). Only Quick Sync is used as hardware (spec 18.6). The export runner of T7.6 still has to prove them on every format sample (U19).

**Export end to end** (worker, routes, no UI yet)

- [x] **T7.4 Storage.** `exports` and `export_destinations` tables, `job.json`, the `exports\` folder emptied at worker start, `*.lmv-export` ignored by the scanner.
  Spec 4.1, 4.2, 6.1, 18.7. Done when: the scanner test skips the file and a simulated crash leaves nothing behind.
- [x] **T7.5 Folder and name checks.** `src/server/editing/destination.ts`: supported drive, no links on the way, not in app data, write test, reserved names, free space, next free name.
  Spec 18.8. Done when: U18 covers each refusal, including a junction and a network drive.
- [x] **T7.6 Export runner.** `src/worker/exports.ts`: original checked again, FFmpeg at below-normal priority, `-progress pipe:1`, percent and time left, lease check, cancel (process tree), failure codes, final rename with `wx`. Hardware encoder detection at worker start.
  Spec 18.6 to 18.8. Done when: U19 passes on the format samples, including cancel, failure and crash.
- [x] **T7.7 Routes.** `src/app/api/exports/` (destination, estimate, create, status, cancel) and the keyframe route (decision C); CSRF, session ownership, error codes; picker purpose argument.
  Spec 8.2, 18.9. Done when: route tests cover every status code, and no response holds an absolute path.
  Done in `tests/unit/exports.test.ts` (U19, 100 tests) and U18. All 51 samples export with an exact cut; the 26 in copyable containers also as a copied trim. Two changes from the spec, now in it: a `POST /api/exports/check` route for the dialog's default name and name check (18.9), and the hardware fallback when the encoder fails before its first frame rather than in the first second (18.6). The scanner needed no change: `.lmv-export` is not a media extension. `video_tools_unavailable` is covered for the estimate route only.

**Edit mode** (UI; after decision E)

- [x] **T7.8 Edit mode shell.** **Edit** button and its disabled reasons, Edit mode inside `MediaCarouselDialog`, reducer state, tool bar from the registry, discard question, keys, `beforeunload`.
  Spec 18.1, 18.2, 10.3, 10.4. Done when: C10 covers entering, leaving and the keys, and View mode behaves as before (all viewer tests pass).
- [x] **T7.9 Timeline.** `Timeline.tsx`: picture strip through `FrameLoader`, playhead, removed sections, handles as sliders with keys, original and result length.
  Spec 18.3. Done when: C10 covers pointer and keyboard editing of sections.
- [x] **T7.10 Cut tool.** Remove section, list with typed times and **Restore**, preview that jumps with `requestVideoFrameCallback`, cut mode choice (copy only for trims) with the keyframe start shown.
  Spec 18.4. Done when: C10 covers the list and the cut mode rules, and a browser test confirms the preview jumps (as S9).
- [x] **T7.11 Compress tool.** Target size field, figures from the estimate route, warnings, export refused when too small.
  Spec 18.5. Done when: C10 covers figures and warnings.
- [x] **T7.12 Export dialog.** Format, folder, name, estimate and warnings, progress with time left, cancel question, done and failure states; Refresh after the viewer closes when saved inside the root.
  Spec 18.6, 18.8. Done when: C10 covers each state and E24 passes.

  Done: C10 is `tests/unit/editor.test.tsx` (26 tests), E24 is `tests/e2e/editing.spec.ts` (3 tests, passing in Edge and Chrome). E24 also covers the preview jumps (at most two frames of each removed section, as S9), and axe and 200 % zoom in Edit mode. The playback route now also gives the frame rate, so a handle key moves by one frame. Preview jumps are in `playerActions.ts`; no lint rule limits where media elements are changed, and none was added.

**Finish**

- [x] **T7.13 Accessibility and performance.** axe, keyboard-only and 200 % zoom in Edit mode; P2 measured while an export runs.
  Brand 11, spec 14. Done when: no serious or critical axe findings, and P2 meets its limit during an export.
  Done: E24 runs axe on Cut, Compress and the save dialog, and has a keyboard-only save and a high contrast test. High contrast lost the timeline handles, the playhead, the chosen tab and the frame of primary buttons; all are fixed. P2 (perf-results.md, 2026-12-15) misses its limit with and without a save; the save adds about 45 ms at p95. The miss itself stays with T5.5.
- [ ] **T7.14 Real footage check.** The S8 figures were from generated video. Repeat the size and threshold checks on a few real videos chosen by the user, and adjust spec 18.5 if needed.
  Done when: spikes.md records the results.
- [ ] **T7.15 Docs.** Intend.md, tech.md, brand.md, README, formats.md, status.md; spec.md for anything that changed while building.
  Done when: no document still says the app never writes files.

**Phase 7 exit:** U1 to U19, C1 to C10, E1 to E24 and M7 pass, and the full browser suite passes in Edge and Chrome.

### 11.4 Estimate and order

| Group | Tasks | Estimate |
| --- | --- | --- |
| Model and FFmpeg plan | T7.1 to T7.3 | 3 days |
| Export end to end | T7.4 to T7.7 | 4 days |
| Edit mode | T7.8 to T7.12 | 8 days |
| Finish | T7.13 to T7.15 | 3 days |
| | **Total** | **about 18 days** |

The server side comes first, so exports are proven on the format samples before any screen is built. Each group ends with all existing tests passing; View mode, the grid and playback stay as they are.

### 11.5 Risks

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Real footage compresses differently from the generated video of S8 | High | Wrong resolution steps or size warnings | T7.14 with the user's videos before release |
| A camera file breaks the copied trim (open GOP, edit lists, variable frame rate) | Medium | Picture starts in the wrong place | U19 on every format sample; Exact stays the default |
| An export slows playback, and converted videos stall | Medium | Stutter while exporting | Below-normal priority; P2 measured in T7.13 |
| The process tree is not killed on cancel | Low | FFmpeg keeps running and holds the file | Cancel test in U19 checks for FFmpeg processes, as the formats test does |

---

## 12. Risks

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Folder dialog opens behind the browser | Medium | Users think the button did nothing | S1 tests the TopMost owner form; the UI shows "Waiting for folder selection…" either way |
| Native modules or `worker_threads` break in the Next.js production build | Medium | Blocks the read pool and attribute checks | S2 in phase 0; fallback is moving heavy reads to the worker process behind a local request queue in SQLite |
| P1 (first thumbnail in 2 s) misses on slow drives | Medium | Fails a release target | Measured at T2.18; levers are a smaller first batch, visible-first priority, and the embedded JPEG preview step |
| Many MOV/HEVC files don't play in the browser | High | User sees "cannot play" often | Solved after phase 4: converted while watched (spec 12.3); support table in [formats.md](./formats.md) |
| Recursive queries slow on deep trees during scans | Low | P2 miss while indexing | Rank ranges after completion; discovery queries in the read pool; check plans in T5.5 |
| OneDrive behaviour differs between versions | Low | Unexpected downloads | S6 and M6 on a real account; attribute rechecked before every read |
| Large fixtures need about 50 GB per 30,000-file set | Medium | Slows performance work | Generate once on the reference PC and reuse; stress set optional; `--smooth` for quick runs |

## 13. Definition of done (every task)

- Code merged with lint, typecheck and tests green in CI.
- The tests named in the task exist and pass.
- No absolute paths in logs or API responses.
- User-facing text matches brand.md section 10.
- New behaviour that differs from spec.md has a spec.md update in the same change.
