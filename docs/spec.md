# Local Media Viewer | Specification

This document turns the product intent in [Intend.md](./Intend.md) and the technical design in [tech.md](./tech.md) into one buildable specification. Where the two documents leave a detail open, this spec makes a decision and marks it **[Decision]**. Decisions on the questions raised during review are summarised in [Resolved questions](#17-resolved-questions).

Requirement keywords: **MUST** is required for the first release, **SHOULD** is expected unless there is a recorded reason not to, **MAY** is optional.

---

## 1. Scope

### 1.1 In scope (first release)

- One person, one Windows 11 PC, browser and app on the same machine.
- Choose a root folder, scan it and its subfolders, browse a folder tree and a thumbnail grid, and view items in a modal carousel.
- Formats: JPEG, PNG, WebP, GIF images; videos in MP4, QuickTime, WebM, Matroska, MXF, MPEG-TS, 3GP, AVI, Windows Media, MPEG, Flash and Ogg files. [formats.md](./formats.md) lists codecs, support and limits.
- Videos the browser cannot play are converted while they are watched, if FFmpeg is installed (12.3).
- Collections of 30,000+ items with interactive use while scanning.
- Originals are read-only. Everything works offline.
- Video editing: remove sections and compress to a target size, exported as a new file in a chosen format and folder (section 18). The only writes to the user's folders are these new files.
- OneDrive (and other cloud) online-only files are listed but never downloaded (section 6.7).

### 1.2 Out of scope

Editing photos, editing videos beyond cutting and compressing (18.10), renaming, moving, deleting, overwriting any file, cloud sync, remote access, saving the videos converted for playback (12.3), playing copy-protected files, filesystem watching (use **Refresh**), other operating systems (kept possible through the `FolderPicker` interface), formats beyond those listed (HEIC, RAW and so on).

### 1.3 Target environment

| Item | Value |
| --- | --- |
| OS | Windows 11, signed-in interactive user |
| Browser **[Decision]** | Current stable Microsoft Edge and Google Chrome. Firefox is best-effort and not part of release checks. |
| Runtime | Node.js active LTS at build time, pinned in `package.json` `engines` and the lockfile |
| External tools | FFmpeg and FFprobe, located through `FFMPEG_PATH` / `FFPROBE_PATH` or `PATH`. Optional: without them there are no video previews, and only videos the browser plays by itself can be watched (10.8, 11.4). |
| Network | None required. No CDN fonts, analytics or telemetry. Set `NEXT_TELEMETRY_DISABLED=1` in the launcher. |

---

## 2. Glossary

| Term | Meaning |
| --- | --- |
| Root | The folder the user picked. Everything shown is inside it. |
| Generation | One scan of a root. Refresh creates a new generation. Rows from older generations are never returned. |
| Selection | The tuple (rootId, generation, folderId, recursive, order) that defines what the grid and carousel show. |
| Recursive | The **Include subfolders** setting. On: the folder and all descendants. Off: direct files only. |
| Discovery order | Order in which the scanner found items (`seq`). Used while a scan runs. |
| Natural order | Final order after a scan: relative folder path, then filename, using natural comparison (section 6.3). |
| Position | One-based index of an item within the current selection and order. |
| Opener | The grid card that opened the carousel. |
| Last viewed item | The item showing in the carousel when it closes. Focus returns to its card. |
| View mode, Edit mode | How the viewer shows a video: to watch it, or to cut and compress it (18.1). |
| Project | The edits made to one video, as a list of operations, until it is exported (18.2). |
| Export | Writing a new video file from the original and a project (18.6). |
| Online-only file | A cloud placeholder (for example OneDrive "files on demand") whose contents are not on the disk. Reading it would start a download. |

---

## 3. Architecture

```
Browser (React UI)  --HTTP 127.0.0.1-->  Next.js server (Route Handlers, Node runtime)
                                              |  read/write          \
                                              |                        > FFprobe, and FFmpeg for the video being watched (12.3)
                                              v                        > PowerShell folder picker (spawned per request)
                                         SQLite catalogue (WAL)
                                              ^
                                              |  read/write
                                         Worker process (scanner, thumbnail jobs, rank builder, video exports)
                                              |
                                         Sharp / FFmpeg / FFprobe
```

| Component | Responsibility |
| --- | --- |
| Next.js app (App Router, React, TypeScript, CSS Modules) | Dashboard UI, local API, session and CSRF checks, folder picker launch, catalogue reads, byte streaming |
| Read pool | 2 `worker_threads` inside the Next.js server holding read-only better-sqlite3 connections, so recursive and count queries never block the HTTP event loop |
| Worker process | Directory scanning, metadata inserts, thumbnail generation, video probing, rank building, purging retired rows, video exports (18.6) |
| SQLite catalogue | Shared state between server and worker. WAL mode, short transactions, `busy_timeout` 2000 ms |
| Thumbnail cache | WebP files plus a small persistent index database, outside the archive |
| Launcher | `scripts/launcher.mjs` (Node), started by `npm start` or the thin `scripts/start.ps1` wrapper: purges the catalogue, checks tools, starts worker and server, opens the browser, stops both on Ctrl+C or a `stop` line on stdin. Node handles child processes and signals more reliably than PowerShell, and a cmdlet-free wrapper avoids pwsh's slow first cmdlet call (spike S1). |

### 3.1 Server and worker coordination **[Decision]**

- The server and worker communicate only through SQLite. No sockets or pipes.
- The server writes `roots`, `jobs` and lease rows. The worker polls `jobs` every 100 ms when idle and immediately after finishing a job.
- The worker writes a heartbeat to `service_state` every 2 s. If the heartbeat is older than 10 s, the status endpoint reports `workerAvailable: false` and the UI shows "Indexing service stopped. Restart the app."
- `npm run dev` also goes through the launcher (`--dev`): it bundles the worker, starts it, and runs `next dev` in place of the built server.
- The launcher restarts a crashed worker up to 3 times. On start, the worker treats any root with `status = scanning` as interrupted and starts a new generation for it (same as Refresh). Open tabs then show the "refreshed" banner from 9.8.

### 3.2 Packaging

- Mark `better-sqlite3`, `sharp` and `koffi` as server external packages in `next.config`. `koffi` calls `GetFileAttributesW` for the online-only check (6.7) from both the worker and the server.
- Route Handlers that touch the filesystem or SQLite declare `export const runtime = 'nodejs'` and `export const dynamic = 'force-dynamic'`.
- The worker is bundled separately (for example with esbuild) to `dist/worker.js`.
- Do not hold shared state in module-level variables inside Route Handlers. Next.js can load separate module instances per route. Session, picker lock and active-root state live in SQLite.
- Create read-pool threads with `process.getBuiltinModule("node:worker_threads").Worker`. A statically imported `Worker` makes Turbopack treat the entry as a bundling target and fail the build (spike S2).
- Mark runtime paths passed to `spawn()` or `fs` with `/*turbopackIgnore: true*/` so Turbopack does not trace the whole project (spike S2).

### 3.3 Source layout

| Path | Contents |
| --- | --- |
| `src/proxy.ts` | Host check and content security policy for pages (8.1) |
| `src/app/page.tsx` | Dashboard shell and client entry point |
| `src/app/api/` | Route handlers (section 8) |
| `src/features/browser/` | `App`, `MediaDashboard`, `Welcome` with `usePickRoot`, `FolderTree`, `Breadcrumbs`, `ScanStatus`, `MoreMenu`, `MediaGrid`, `MediaCard`; which root is open in this and other tabs (`openRoot.ts`) |
| `src/features/ui/` | Shared controls: buttons, switch, banner, spinner (brand 9), and the icons (`icons.ts`) |
| `src/features/viewer/` | `MediaCarouselDialog`, `useCarousel`, `ImageViewer`, `VideoSlide`, and how a video is played (`playbackPlan.ts`) |
| `src/features/editor/`, `src/shared/editing/`, `src/server/editing/`, `src/worker/exports.ts` | Video editing (18.10) |
| `src/server/playback/` | What is inside a video (`probe.ts`), and converting it (`conversion.ts`, `tsSegments.ts`) |
| `src/server/tools.ts` | Finds FFmpeg and FFprobe |
| `src/shared/mediaTypes.ts`, `src/shared/playback.ts` | The one list of formats and extensions, and which codecs the browser is asked about |
| `src/server/` | Session and CSRF (`http/guard.ts`), host checks, path validation (`paths.ts`, `roots/validate.ts` with `isSupportedLocation`), catalogue queries (`catalogue/`), schema (`db/schema.ts`), folder picker (`picker/`), read pool, range handling, signature sniffing |
| `src/shared/fileAttributes.ts` | `isOnlineOnly(path)` wrapper over `GetFileAttributesW`, mockable in tests |
| `src/worker/` | Scanner, job queue, thumbnail generators, rank builder, cancellation, purge |
| `src/shared/` | API types, zod schemas, natural sort key function, error codes |
| `scripts/` | `launcher.mjs`, `app-log.mjs`, `start.ps1`, `pick-folder.ps1`, `build-node.mjs` |
| `tests/` | Unit, component, Playwright and performance suites; fixture generators; checks to run on a real archive (`checks/`, 15.4) |

---

## 4. Data storage

### 4.1 Locations

All under `%LOCALAPPDATA%\LocalMediaViewer\`:

| Path | Lifetime |
| --- | --- |
| `catalogue.db` (+ `-wal`, `-shm`) | Per app session. Deleted by the launcher at start and on clean exit. |
| `thumbs\<aa>\<bb>\<hash>.webp` | Persistent until LRU eviction or **Clear thumbnail cache** |
| `thumbs\tmp\` | Thumbnails being written. Emptied when the worker starts. |
| `thumbs.db` | Persistent index for the thumbnail cache (key, bytes, durationMs, lastAccessMs) and its total size, and the dates found inside files (6.8) |
| `exports\<id>\` | A running export's `job.json` (the path of its unfinished file), `ffconcat` list and pass logs (18.7). Deleted with the export. When the worker starts, it deletes the unfinished files named in any `job.json` left behind, then empties `exports\`. |
| `logs\app-YYYYMMDD.log` | Rotated daily, 7 days kept. The launcher writes everything that it, the server and the worker print. Absolute paths are replaced before a line is written: `<app>`, `<data>` or `<path>`. |

The scanner MUST skip the `LocalMediaViewer` directory if it lies inside the chosen root.

### 4.2 Catalogue schema

IDs are random, opaque strings with a type prefix (`r_`, `f_`, `m_`, `s_`), 16 base64url characters after the prefix. **[Decision, phase 1]** `jobs` and `skipped` rows use integer ids instead: they are never sent to the client, and an integer key gives the queue its insertion order. The schema lives in `src/server/db/schema.ts` so it bundles into the server, worker and read pool. A catalogue with another schema version is emptied when opened, not migrated: it only describes one session.

**sessions**

| Column | Notes |
| --- | --- |
| id | PK, value of the session cookie |
| csrfToken | 32 random bytes, base64url |
| activeRootId | Nullable |
| lastFailedPick | Nullable server-side path for "Retry" (never sent to the client) |
| viewerLeaseUntilMs | Carousel-open lease (section 10.2) |
| createdAtMs | |

**roots**

| Column | Notes |
| --- | --- |
| id | PK |
| sessionId | FK |
| canonicalPath | Absolute, from `fs.realpath.native` |
| displayName | Last path segment, or drive label such as `D:\` |
| activeGeneration | Integer, starts at 1 |
| status | `scanning`, `complete`, `failed`, `cancelled` |
| failureCode | Nullable, for example `root_unavailable` |
| discoveredCount, skippedCount, onlineOnlyCount | Running totals for the active generation |
| ranksReady | 0/1. Set in the same transaction that publishes ranks |
| datesState, datedCount | `pending`, `ready` or `failed`, and how many items have a date so far (6.8) |
| restorePath | Relative folder path to restore after Refresh, nullable |
| restoreFolderId | Set by the scanner when `restorePath` is rediscovered |
| scanStartedAtMs, scanCompletedAtMs | |

**folders**

| Column | Notes |
| --- | --- |
| id, rootId, generation, parentId | `parentId` null for the root folder |
| name, relativePath | `relativePath` uses `/`, empty string for root |
| nameKey, pathKey | Natural sort keys (6.3) |
| depth | Root = 0 |
| scanState | `pending`, `scanned`, `skipped` |
| skipReason | Nullable, see 6.2 |
| hasChildren | 0/1, updated as children are found |
| directCount | Media directly in this folder |
| subtreeStart, subtreeEnd | Global rank interval of the subtree, null until ranks are published or if the subtree is empty |
| subtreeCount | Media in the subtree |

Indexes: `(rootId, generation, parentId, nameKey)`, unique `(rootId, generation, relativePath)`.

**media**

| Column | Notes |
| --- | --- |
| id, rootId, generation, folderId | |
| name, nameKey, ext | |
| kind | `image` or `video` |
| sizeBytes, mtimeMs | From `fs.stat` |
| fileDev, fileIno | From `fs.stat({ bigint: true })`, stored as text. Used for identity checks. |
| seq | Discovery sequence, monotonically increasing per generation |
| globalRank | Dense rank across the root in natural order, null until published |
| localRank | Dense rank within the folder, null until published |
| takenMs | When it was taken (6.8), null until read |
| dateRank | Dense rank across the root, newest first. Valid once `datesState = ready` |
| durationMs | Nullable |
| availability | `local` or `online_only` (6.7) |
| thumbnailState | `pending`, `ready`, `failed`, `unavailable`. Online-only items stay `pending` with no job queued. |
| thumbKey | Cache key hash once known |
| detectedMime | Set after the first signature check |
| probe | JSON with container, codecs, picture size, length, protection and interlacing of a video (11.4); for editing also the start time, bitrates (file, video, sound), frame rate, and the picture size as shown, with rotation and pixel shape applied (18.5). Null until it is probed |

Indexes: `(rootId, generation, seq)`, `(rootId, generation, folderId, seq)`, `(rootId, generation, globalRank)`, `(rootId, generation, folderId, localRank)`, `(rootId, generation, dateRank, globalRank, folderId, takenMs)`, unique `(rootId, generation, folderId, name)`.

**jobs**

| Column | Notes |
| --- | --- |
| id, rootId, generation, mediaId | `mediaId` null for scan, rank, dates and purge jobs |
| type | `scan`, `thumbnail`, `rank`, `dates`, `purge`, `export` |
| lane | `control` (scan, rank, purge), `dates`, `image`, `video` or `export`. Each lane has its own limit of running jobs (11.1), so thumbnails never hold up a scan. |
| priority | 0 = carousel active, 1 = carousel neighbour, 2 = visible card, 3 = speculative, 5 = dates, 9 = purge |
| state | `queued`, `running`, `done`, `failed`, `cancelled` |
| attempts, lastErrorCode, notBeforeMs, updatedAtMs | |

Index: `(state, lane, priority, id)`; unique `(rootId, generation, mediaId, type)` where `mediaId` is not null.

**skipped**: `id, rootId, generation, relativePath, entryKind (folder|file), reason`.

**service_state**: key/value rows for `workerHeartbeatMs`, `pickerLock`, `ffmpegAvailable`, `ffprobeAvailable`, `hardwareEncoders` (18.6).

**exports** (18.6): `id, sessionId, mediaId, state (queued|running|cancelling|done|failed|cancelled), project, settings, source (JSON), destinationPath, label, insideRoot, fileName, partPath, percent, startedAtMs, finishedAtMs, remainingMs, leaseUntilMs, errorCode, createdAtMs`. **[Decision]** This table is the queue of exports; they are not rows of `jobs`, which belong to a root and a generation and are cancelled by a Refresh. `source` holds what the worker needs to check the original again (12.1) and to build the command. `source`, `destinationPath` and `partPath` hold absolute paths and never leave the server. `label` is the folder as the dialog shows it (18.6), fixed when the export is requested.

**export_destinations** (18.8): `id, sessionId, path, label, insideRoot`.

---

## 5. Selecting a root

### 5.1 First visit

1. With no active root, the dashboard shows a centred panel: **Choose root folder**, with the text "Browse your photos and videos where they already are. The app scans the folder you pick and all its subfolders. Your files are never changed." (layout in [brand.md](./brand.md) 8.1)
2. Pressing it calls `POST /api/roots/pick`. While the picker is open the button shows "Waiting for folder selection…" and is disabled.
3. Cancel: the server returns 204. The view is unchanged.
4. Success: the server returns 201. The UI shows the root in the tree, starts the grid in discovery order and polls status.
5. The user can browse, open media or change root while the scan continues.

### 5.2 Picker process

- The server spawns `scripts/pick-folder.ps1` with `child_process.spawn`, `shell: false`, and a fixed argument array. No request data is ever placed in the arguments. The only optional argument is a server-held starting path (used for Retry).
- **[Decision]** Executable: `pwsh.exe` if found (gives the modern Windows folder dialog), otherwise `powershell.exe`. Arguments: `-NoProfile -NonInteractive -ExecutionPolicy Bypass -STA -File <script> [-StartAt <path>] [-Purpose export]`. `-Purpose export` is the picker for where to save a video (18.9).
- Script behaviour:
  - Calls no cmdlets (`Test-Path`, `New-Object`, `ConvertTo-Json` and so on). In pwsh 7 the first cmdlet call searches every module folder and took 4 to 5 s on the development PC; with .NET calls only, the dialog appears in 1.2 to 1.6 s (spike S1). Loads WinForms with `[Reflection.Assembly]::Load('System.Windows.Forms')`, falling back to `Add-Type` on Windows PowerShell 5.1.
  - Sets `[Console]::OutputEncoding` to UTF-8 so non-ASCII paths survive.
  - Uses `System.Windows.Forms.FolderBrowserDialog` with `ShowNewFolderButton = $false` and a description "Choose a folder to browse". With `-Purpose export`: "Choose where to save the video", with the new-folder button.
  - Shows the dialog owned by a hidden `TopMost` form so it appears in front of the browser. `TopMost` MUST be set after the form is shown: set before, it has no effect and the dialog opens behind the browser.
  - Writes one JSON line to stdout: `{"status":"selected","path":"D:\\Photos","driveType":"Fixed"}` or `{"status":"cancelled"}`. `driveType` comes from `System.IO.DriveInfo`.
- One picker at a time across the app. A second request returns 409 `picker_busy`, and the message says where to look for the open dialog.
- If the page that opened the picker is closed or reloaded, the server closes the dialog and treats the result as cancelled.
- The lock holds the server's process ID and an expiry time. A lock from a server that is no longer running is ignored.
- If the picker has not returned after 10 minutes, the server kills it and treats the result as cancelled.
- `FolderPicker` is a TypeScript interface (`pick(startAt?): Promise<PickResult>`). The Windows implementation is the only one shipped. Browser tests use a stub selected by the `MEDIA_VIEWER_PICKER=stub` environment variable.

### 5.3 Validation and commit

The server MUST check all of these before switching roots:

| Check | Failure code |
| --- | --- |
| Path exists | `root_not_found` |
| Resolves with `fs.realpath.native` to a directory | `root_not_directory` |
| `isSupportedLocation`: not a UNC path (`\\server\share`) and `driveType` is not `Network`. Fixed, removable (USB, external) and `subst` drives are allowed. **[Decision]** | `root_not_local` |
| `fs.opendir` succeeds and the first read succeeds | `root_unreadable` |
| Not inside or equal to the app data directory | `root_is_app_data` |

On success, in one transaction: create the root row (generation 1, `status = scanning`), insert the root folder row, enqueue a `scan` job, set `sessions.activeRootId`, mark the previous root's jobs `cancelled` and enqueue a `purge` job for the previous root. Then respond 201.

On failure, respond 422 with the code, keep the previous root active and store the path in `sessions.lastFailedPick`. The UI shows the reason with **Retry** (reopens the picker starting at the failed folder via `{"startAt":"lastFailed"}`) and **Choose another folder**.

Network locations are rejected in the first release because the performance targets assume local storage and network shares add disconnect and path-safety cases. All location rules live in `isSupportedLocation`, so adding network support later means relaxing that one function and adding a slow-drive test run.

A successful root change clears the client's tree, grid, carousel and all cached queries for the old root.

---

## 6. Scanning

### 6.1 Walk

- Breadth-first, asynchronous, at most 4 directory reads in flight.
- `fs.opendir` per folder, iterate `Dirent`s. For each file whose extension matches, call `fs.stat({ bigint: true })` for size, mtime, dev and ino.
- Extensions, case-insensitive: `.jpg .jpeg .jpe .png .webp .gif` for images, and `.mp4 .m4v .m4p .mov .qt .webm .mkv .mk3d .mxf .mts .m2ts .ts .3gp .3g2 .avi .wmv .asf .mpg .mpeg .m2v .vob .flv .f4v .ogv .ogg` for videos. `src/shared/mediaTypes.ts` is the only place that lists them.
- **[Decision]** `.ts` is also TypeScript source code, and `.ogg` is mostly music. For these two the walk reads the first 4 KB and lists the file only if it holds video (11.5). Online-only ones are left out, because reading them would start a download.
- Skip entries where `Dirent.isSymbolicLink()` is true (Windows junctions report as links in Node). Record them in `skipped` with reason `link`.
- **[Decision]** At a drive root, silently ignore `$RECYCLE.BIN` and `System Volume Information`. They are not reported as skipped.
- **[Decision, phase 3]** Silently ignore files whose name starts with `._`. macOS writes them next to each photo on drives it did not format. They hold metadata (4 KB in the archives checked) and no picture, and would show up as broken photos.
- **[Decision]** Silently ignore files ending in `.lmv-export`: exports that are still being written (18.8).
- Record every folder, including empty ones. Set `scanState = scanned` once its entries are read.
- For each matching file, also call `isOnlineOnly` (6.7) and store `availability`.
- Insert media in batches of up to 200 rows or every 100 ms, whichever comes first. Each batch is one short transaction that also updates `roots.discoveredCount` and the affected folders' `hasChildren` and `directCount`.
- Before each directory read and each batch, check that the root and generation are still active. If not, stop without writing.
- Apart from `.ts` and `.ogg` files, do not read file contents during the walk. Duration probing and signature checks happen later so discovery is never blocked.

### 6.2 Failures during the walk

| Situation | Behaviour |
| --- | --- |
| Subfolder access denied | Insert the folder with `scanState = skipped`, `skipReason = access_denied`, add a `skipped` row, continue |
| File stat fails | Add a `skipped` row (`entryKind = file`, reason `io_error`), continue |
| Link or junction | Add a `skipped` row with reason `link`, continue |
| Path too long or invalid name | Reason `invalid_path`, continue |
| Root itself becomes unreadable (drive disconnected) | Stop. Set `status = failed`, `failureCode = root_unavailable` |

**After a complete scan [Decision, phase 4].** When an original cannot be opened, the server checks whether the root itself is still there. If not, it sets `failureCode = root_unavailable` and leaves `status` as it is. No preview jobs start while the code is set, and a preview that fails because the root is gone is tried again later instead of being marked failed. The status endpoint checks the folder again and clears the code once it is back, so nothing has to be rescanned. A failed scan needs **Refresh**.

### 6.3 Natural sort keys

One shared function in `src/shared/naturalKey.ts`, used by the scanner and in tests:

1. Normalise the name to NFC, then lower-case with `toLowerCase()` (locale-independent).
2. Replace each run of ASCII digits with its value left-padded with zeros to 20 characters. Runs longer than 20 digits are kept as-is.
3. `nameKey` is the result. `pathKey` joins the `nameKey` of each path segment with `\u0001`. The root folder's `pathKey` is the empty string.

Comparison is plain binary string comparison, so SQLite can sort with its default collation. Ties are broken by the raw name (binary), then by ID.

Because `\u0001` sorts below every printable character, a folder's direct files come first, followed by each child subtree in natural order. Examples: `2.jpg` < `10.jpg`; `Trips` < `Trips/Beach` < `Trips2`.

### 6.4 Completion and ranks

When the walk ends:

1. Set the folder tree final, then enqueue a `rank` job at priority 0.
2. The rank job walks the folder tree depth first: a folder's own media ordered by `(nameKey, name, id)`, then each child folder in the same order with its whole subtree. It assigns `globalRank` 1..N and `localRank` per folder, so every subtree is one contiguous rank range. **[Decision, phase 2]** Sorting by `pathKey` does not give this: folders such as `img1` and `img01` share a `pathKey`, and their files would interleave. It computes `subtreeStart`, `subtreeEnd`, `subtreeCount` and `directCount` per folder.
3. It writes the ranks in batches into the rows, then in one final transaction sets `ranksReady = 1`, `status = complete` and `scanCompletedAtMs`. Clients only see natural order once this flag is set.

If the rank job fails for good, the worker marks the root complete with `ranksReady = 0` and the grid stays in discovery order. For 30,000 items this job SHOULD finish in under 2 seconds on the reference PC.

### 6.5 Refresh

- `POST /api/roots/{rootId}/refresh` with optional `{"selectedFolderId": "..."}`.
- The server increments `activeGeneration`, inserts the new root folder, sets `status = scanning`, `ranksReady = 0`, `datesState = pending`, stores the selected folder's relative path in `restorePath` (without `selectedFolderId`, the path of an unfinished refresh is kept), cancels old-generation jobs, enqueues a scan and a purge of the old generation.
- When the scanner inserts a folder whose `relativePath` equals `restorePath`, it sets `restoreFolderId`. The client then selects it.
- If the scan completes without finding it, the client selects the root and shows "The folder *Trips/Beach* no longer exists."
- Until then, the tree shows the new generation and the toolbar shows "Looking for Trips/Beach…".

### 6.6 Root change and late results

- Every request and response carries rootId and generation. The client drops any response whose rootId or generation differs from the current selection.
- TanStack Query keys include rootId, generation, folderId, recursive and order. On root change the client removes all queries for the old root and aborts in-flight requests with `AbortController`.
- The worker checks the active root and generation before writing any batch or thumbnail result and kills running FFmpeg children for cancelled roots.

### 6.7 Online-only files **[Decision]**

Windows 11 backs up the Pictures folder to OneDrive by default, so many archives contain online-only placeholders. Listing and `stat` do not download them. Reading their contents does, which would break the read-only and offline expectations.

- `isOnlineOnly(path)` calls `GetFileAttributesW` through `koffi` and returns true when `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS` (0x400000) or `FILE_ATTRIBUTE_OFFLINE` (0x1000) is set. Each call costs about 100 µs. The scanner and server MUST use the async variant (`koffi` `.async()`, on a worker thread) so calls overlap with `fs.stat`: this adds about 0.5 s per 30,000 files, against 2 to 3 s for synchronous calls that block the event loop (spike S5).
- Node reports placeholders as ordinary files (`Dirent.isFile()` true, `isSymbolicLink()` false), and `fs.stat` on them does not trigger a download (spike S6).
- The scanner records these items with `availability = online_only`, counts them in `roots.onlineOnlyCount`, and queues no thumbnail or probe job for them.
- The server calls `isOnlineOnly` again before every thumbnail or content read (12.1). A file the user has made available offline since the scan is served normally, and its catalogue row is updated to `local` with a thumbnail job queued. A local file that has since become online-only (OneDrive "Free up space") is refused.
- Folders are never skipped for being cloud-backed. Only file contents are protected.

### 6.8 Dates **[Decision]**

The transaction that publishes the ranks also queues a `dates` job. It finds out when each item was taken, then numbers all items from the newest to the oldest (`dateRank`; folder order decides between equal dates) and sets `datesState = ready`. Nothing waits for it except sorting by date.

| File | Date |
| --- | --- |
| JPEG, PNG, WebP | EXIF: `DateTimeOriginal`, then `DateTimeDigitized`, then `DateTime` |
| MP4, MOV and related files | Creation time in the movie header, which is UTC, shown in this PC's time zone |
| Every other file, and files without a usable date | Modified date of the file |

- A date that cannot be right is ignored: one that does not exist, lies in the future, or is older than 1826 for photos and 1990 for videos. Cameras without a set clock write such dates.
- EXIF dates carry no time zone. `takenMs` holds the clock time of the camera as if it were UTC, so a photo taken on 1 May stays in May wherever the app runs.
- Only a small part of each file is read, through the checks of 12.1. Online-only files are never opened and use their modified date.
- Dates found inside files are kept in `thumbs.db` under the key of 11.2, so a second visit opens no file. A date that could not be read is not kept. 30,000 files take 63 s the first time on the reference PC, or 165 s while previews are being made, and 8 s after that.
- The job stops starting new files while the viewer is open (10.2), continues where it stopped after a crash, and gives up with `datesState = failed` after a second crash or repeated errors. If the root is lost, no date is written; the job is tried again.

---

## 7. Querying the catalogue

### 7.1 Discovery mode (`order=discovery`)

- Recursive: `WITH RECURSIVE sub(id) AS (...)` over `parentId`, then `media WHERE folderId IN sub ORDER BY seq`.
- Direct: `WHERE folderId = ? ORDER BY seq`.
- `totalFound` and the anchor's position are computed in the same read transaction as the page.
- An empty result past the end while `status = scanning` means "nothing yet", not "finished".

### 7.2 Natural mode (`order=natural`)

Only valid when `ranksReady = 1`. Otherwise the server returns 409 `order_not_ready`.

- Recursive: items with `globalRank BETWEEN subtreeStart AND subtreeEnd`. Position = `globalRank - subtreeStart + 1`. Total = `subtreeCount`.
- Direct: `folderId = ? ORDER BY localRank`. Position = `localRank`. Total = `directCount`.
- Page jumps and neighbour lookups use rank ranges, so cost does not depend on position.

### 7.3 Cursors

- Opaque base64url JSON: `{ rootId, generation, folderId, recursive, order, key, dir }`, where `key` is the last `seq` or rank and `dir` is `next` or `prev`.
- A cursor is stale, returning 409 `stale_cursor`, when its rootId or generation is no longer active, or when any field differs from the request parameters.
- **[Decision]** Discovery cursors stay valid after a scan completes while the generation is active. This lets the open carousel keep its discovery order. The client stops using them for the grid once ranks are ready.

### 7.4 Date mode (`order=date`)

Only valid when `datesState = ready`. Otherwise the server returns 409 `order_not_ready`.

- Newest first, by `dateRank`. Recursive: items with `globalRank BETWEEN subtreeStart AND subtreeEnd`. Direct: `folderId = ?`.
- A folder's items are scattered over `dateRank`, so pages and positions are counted, as in discovery mode. One index holds every column the filter and the month list need.

---

## 8. Local API

### 8.1 Common rules

- All routes require a valid session cookie, except `GET /api/session`, which creates one.
- `POST`, `PUT` and `DELETE` require `Origin` equal to the app origin and header `X-CSRF-Token` equal to the session token. Otherwise 403 `csrf_failed`.
- Every route validates `Host` against `127.0.0.1:<port>` and `localhost:<port>`. Otherwise 403 `bad_host`.
- Every folder and media ID must belong to the session's active root and generation, or the route returns 404 `not_found`.
- Error body: `{ "error": { "code": "stale_cursor", "message": "This list changed. Reloading." } }`. Messages never include absolute paths.
- Responses send `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and a CSP with at least `frame-ancestors 'none'`, `img-src 'self' blob:`, `media-src 'self' blob:`, `connect-src 'self'`. No CORS headers.
- **[Decision, phase 4]** Responses also send `Cross-Origin-Resource-Policy: same-origin`. `SameSite=Strict` ignores the port, so without it a page from another program on this PC could show previews.
- Pages get the same Host check and a stricter CSP: `default-src 'none'`, and scripts and styles only from the app with a nonce that is new for every request. The development server also allows `eval` and inline styles, which Next.js needs there.
- Request bodies and query strings are validated with zod schemas from `src/shared/`. Invalid input returns 400 `invalid_request`.

### 8.2 Routes

Routes marked *added* are not in tech.md. They fill gaps needed to implement it.

| Method and route | Result |
| --- | --- |
| `GET /api/session` *added* | Creates the session if missing (sets cookie). 200 `{ csrfToken, activeRoot: { rootId, generation, displayName, rootFolderId } \| null, tools: { ffmpeg, ffprobe }, thumbnailCacheBytes }`. `rootFolderId` lets a reloaded page show the tree without another request. |
| `POST /api/roots/pick` | Body `{ startAt?: "lastFailed" }`. 201 `{ rootId, rootFolderId, generation, displayName }`, 204 on cancel, 409 `picker_busy`, 422 validation codes (5.3), 500 `picker_unavailable` |
| `POST /api/roots/{rootId}/refresh` | Body `{ selectedFolderId? }`. 202 `{ generation, rootFolderId, restorePath }`. `restorePath` is null when the root was selected |
| `GET /api/roots/{rootId}/status` | See 8.3 |
| `GET /api/folders/{folderId}` *added* | `{ id, name, relativePath, scanState, hasChildren, ancestors: [{ id, name }] }`, used for breadcrumbs and refresh restore |
| `GET /api/folders/{folderId}/children` | `{ folders: [{ id, name, relativePath, hasChildren, scanState, skipReason }] }` in natural order. tech.md's "expansion state" is read as `hasChildren` and `scanState`; expansion itself is client state. |
| `GET /api/folders/{folderId}/media` | See 8.4 |
| `GET /api/folders/{folderId}/timeline` *added* | See 8.5 |
| `GET /api/media/{id}/thumbnail` | Query `priority=active\|neighbour\|visible` (default `visible`). 200 `image/webp`, with `X-Duration-Ms` for a video whose duration is known; 202 with `Retry-After: 1` while queued (and raises job priority); 422 `thumbnail_failed`, `video_tools_unavailable` or `online_only`; 404 `not_found` or `file_unavailable` |
| `GET` or `HEAD /api/media/{id}/content` | Original bytes, see 12.2. 422 `online_only` for online-only files; 415 `unsupported_media` when the signature is not in 11.5; 404 `not_found` or `file_unavailable` |
| `GET /api/media/{id}/playback` *added* | `{ info: { container, videoCodec, audioCodec, width, height, durationMs, protected, frameRate } \| null, tools }`. `frameRate` (null when the file does not say) is for the handles of Edit mode (18.3). `info` is null if FFprobe is missing or cannot read the file. Errors as for `content` |
| `GET /api/media/{id}/stream/index.m3u8` *added* | HLS playlist of the converted video (12.3). 422 `conversion_failed` for files without a picture or a known length and for protected ones; 422 `video_tools_unavailable`; other errors as for `content` |
| `GET /api/media/{id}/stream/{n}.ts` *added* | Segment `n`, 4 seconds long |
| `GET /api/media/{id}/frame?at={seconds}` *added* | A small JPEG from near that time, for the seek bar (12.4). `at` is a whole number. 422 `thumbnail_failed` or `video_tools_unavailable`; other errors as for `content` |
| `DELETE /api/media/{id}/stream` *added* | Stops the conversion of this video. 204 |
| `POST /api/exports/destination`, `POST /api/exports/check`, `POST /api/exports/estimate`, `POST /api/exports`, `GET` and `DELETE /api/exports/{id}`, `GET /api/media/{id}/keyframe` *added* | Video editing, see 18.9 |
| `PUT /api/session/viewer` *added* | Body `{ open: boolean }`. Sets or clears the carousel lease (10.2). 204 |
| `POST /api/cache/clear` *added* | Deletes the thumbnail cache. Marks `ready` thumbnails in the catalogue as `pending`. 204 |

### 8.3 Status response

```json
{
  "rootId": "r_x1",
  "generation": 2,
  "sessionActiveRootId": "r_x1",
  "sessionActiveGeneration": 2,
  "status": "scanning",
  "failureCode": null,
  "discoveredCount": 128,
  "onlineOnlyCount": 0,
  "ranksReady": false,
  "datesState": "pending",
  "datedCount": 0,
  "restoreFolderId": null,
  "workerAvailable": true,
  "skipped": {
    "count": 3,
    "entries": [{ "relativePath": "Private", "entryKind": "folder", "reason": "access_denied" }]
  }
}
```

`skipped.entries` holds at most 100 rows. The UI states the total when it is larger.

`sessionActiveRootId` and `sessionActiveGeneration` let a tab notice that another tab changed or refreshed the root (9.8). For a root that is no longer active, the status route returns 409 `root_changed` with the same two fields in the error body.

### 8.4 Media list

Query parameters:

| Parameter | Rules |
| --- | --- |
| `recursive` | `true` or `false`, required |
| `order` | `discovery`, `natural` or `date`, required |
| `cursor` | Optional. Mutually exclusive with `anchorId` and `position` |
| `anchorId` | Optional. Returns the aligned page containing this item |
| `position` *added* | Optional one-based start, must be `1 + k × limit`. Used to fill unloaded spacers after scrollbar jumps or page eviction |
| `limit` | Default 100, maximum 250 |

With none of `cursor`, `anchorId` or `position`, the first page is returned.

Response:

```json
{
  "items": [
    {
      "id": "m_87cd",
      "folderId": "f_a34b",
      "name": "001.MOV",
      "relativeFolder": "Trips",
      "kind": "video",
      "durationMs": 18400,
      "availability": "local",
      "thumbnailState": "pending"
    }
  ],
  "firstPosition": 1,
  "totalFound": 2,
  "totalInSubtree": 2,
  "nextCursor": null,
  "previousCursor": null,
  "order": "natural",
  "scanState": "complete",
  "anchorPosition": null,
  "rootId": "r_x1",
  "generation": 2
}
```

- `totalInSubtree` counts the subtree even when `recursive=false`, so the grid can tell whether **Include subfolders** would help (9.7).
- `nextCursor` is null only when the scan is complete and there are no more items. While scanning, a cursor is returned even at the temporary end.
- Errors: 400 invalid parameters, 404 unknown folder, 409 `stale_cursor` or `order_not_ready`.

### 8.5 Timeline

`GET /api/folders/{folderId}/timeline?recursive=true` says where each month begins in date order, newest first. Months without items are left out. Errors as in 8.4.

```json
{
  "rootId": "r_x1",
  "generation": 2,
  "months": [
    { "month": "2024-08", "firstPosition": 1 },
    { "month": "2002-04", "firstPosition": 214 }
  ]
}
```

---

## 9. Dashboard UI

### 9.1 Layout

| Area | Specification |
| --- | --- |
| Toolbar (top, fixed) | Breadcrumb of the selected folder, each segment a button that selects that folder. **Change root**, **Refresh**, **Include subfolders** and **Sort by date** switches (`role="switch"`), scan status text and a menu with **Clear thumbnail cache (412 MB)**, showing the current size from `thumbnailCacheBytes`. |
| Left panel | Folder tree, default width 280 px, user-resizable between 200 and 480 px. Scrolls on its own. |
| Right panel | Thumbnail grid, scrolls on its own. The tree stays visible while the grid scrolls. Sorted by date, the date rail (9.9) stands at its right edge. |

Visual rules: separate panels with a background tone or a full border, never a thin rule on one edge only. No gradients. Light and dark themes follow `prefers-color-scheme`. Fonts, colour tokens, icons, component states and all user-facing wording are defined in [brand.md](./brand.md); where wording differs, brand.md wins.

### 9.2 Scan status text

| State | Text |
| --- | --- |
| Scanning | `Scanning · 128 items found` |
| Complete, nothing skipped | `12,450 items` |
| Complete, with skips | `12,450 items · 3 skipped` with a **Details** button opening a list of skipped relative paths and reasons |
| Online-only files present | `12,450 items · 830 online only` (combined with skips when both apply). The count is shown during scanning too. |
| Failed | `Scan stopped: the folder is no longer available` with **Refresh** and **Change root** |

Numbers use the browser locale's grouping (`Intl.NumberFormat`).

### 9.3 Folder tree

- Shows the root and nested folders, including empty ones, in natural order.
- Each row: expand/collapse arrow (only if `hasChildren`, or `scanState = pending`), folder name button. Clicking the arrow only expands or collapses. Clicking the name selects. Expanding never changes the grid.
- The selected row is highlighted and has `aria-selected="true"`. The tree uses `role="tree"` with `treeitem` rows and standard arrow-key navigation (Up/Down move, Right expands or moves to first child, Left collapses or moves to parent, Enter selects).
- Skipped folders appear greyed with a warning icon and a tooltip stating the reason. Selecting one shows "This folder couldn't be opened" in the grid area.
- The flattened list of visible rows is virtualised.
- While scanning, children of expanded folders are re-fetched every second.

### 9.4 Include subfolders

- Starts **on** at every app session. Keeps its value when the user changes folders. Not persisted across sessions **[Decision]**.
- On: the selected folder and all descendants. Off: direct files only.

Reference fixture (root contains `cover.jpg`, `Trips/001.MOV`, `Trips/Beach/001.jpg`, `Family/001.jpg`). Natural-order results:

| Selection | Include subfolders | Grid, in order |
| --- | --- | --- |
| Root | On | `cover.jpg`, `Family/001.jpg`, `Trips/001.MOV`, `Trips/Beach/001.jpg` |
| Trips | On | `Trips/001.MOV`, `Trips/Beach/001.jpg` |
| Trips | Off | `Trips/001.MOV` |
| Root | Off | `cover.jpg` |

### 9.5 Grid

- Virtualised by rows with TanStack Virtual, overscan 2 rows above and below.
- Columns: `max(1, floor((width + 8) / (168 + 8)))`, gap 8 px. Card width stretches to fill. Recomputed on resize with `ResizeObserver`.
- Card: a square thumbnail box (image fitted with `object-fit: contain`, neutral background), then one caption line for the filename, plus a second line for the relative parent folder when recursive is on. Row height is fixed per mode, so cards never shift when thumbnails arrive.
- Video cards show a badge with a play glyph and duration: `m:ss` under an hour, `h:mm:ss` from an hour. With unknown duration the badge reads "Video".
- Thumbnail states: `pending` shows a quiet skeleton; `ready` shows the image; `failed` shows a placeholder with the kind icon and the label "Preview unavailable"; `unavailable` (no video tools) shows a generic video card. Online-only items show a cloud icon with the label "Online only" and never request a thumbnail.
- **[Decision, phase 2]** A thumbnail the media list reports as `ready` is loaded by `<img>` straight from its URL. Anything else is fetched with polling on 202 and shown through an object URL; a direct load that fails falls back to this. Loading a screen of finished thumbnails through `fetch` kept the page's main thread busy for about 100 ms.
- A card that appears while the list is scrolling waits 80 ms before asking for its thumbnail. A card that leaves stops its download.
- Long names are truncated in the middle with the full name in `title`.
- The grid uses `role="grid"` with a roving tabindex: one tab stop, arrow keys move between cards, Home/End jump to the first or last item of the selection, PageUp/PageDown move one viewport. Enter or Space opens the carousel. Click opens the carousel.
- **Month headings [Decision]:** in date order (9.9) each month begins on a row of its own under a heading such as `March 2002`, as in Google Photos. The heading is a row of the grid with one cell across all columns, and the arrow keys go over it from card to card: Down goes to the same column, or to the last card of a shorter row. The months come from the timeline (8.5). The grid waits for them, but only until the first failed attempt; after that it shows the cards without headings. The other orders have no headings, since they have no dates.
- Logical row count comes from `totalFound`, plus one row per month heading. Unloaded rows render as fixed-height spacers. Missing pages are fetched by `position` when they come into view.
- The client keeps at most 5 pages of 100 items per active grid query and evicts the least recently viewed. Queries for inactive folders are garbage-collected after 30 seconds.

### 9.6 Grid ordering and anchoring

- While scanning, the grid uses discovery order and grows at the end as items arrive. When the user scrolls to the current end, the next page is fetched. New items found after that are appended on the next status poll.
- When `ranksReady` becomes true and the carousel is closed, the grid switches to natural order:
  1. Record an anchor card and its pixel offset from the top of the viewport: the focused card if it is fully visible, otherwise the first fully visible card.
  2. Fetch the natural page with `anchorId`.
  3. Load the pages around it, then switch order and scroll so the anchor card's row has the same offset.
- If the carousel is open at that moment, the grid and carousel both stay in discovery order until the dialog closes. **[Decision]** This merges Intend.md's "defer reordering" with tech.md's "freeze the viewer order".

### 9.7 Empty and error states

| Situation | UI |
| --- | --- |
| Scanning, nothing in selection yet | "Scanning… no media found here yet" |
| Complete, nothing in selection, recursive off, subtree has media | "No media found in this folder" plus **Include subfolders** |
| Complete, nothing in selection | "No media found" |
| Root unreadable at pick | Message with **Retry** and **Choose another folder**. Previous root stays. |
| Network location picked | "Network folders aren't supported yet. Choose a folder on this PC or an attached drive." with **Choose another folder** |
| Root lost mid-session | Banner: "The folder is no longer available. It may have been moved or the drive disconnected." **Refresh** and **Change root** |
| Picker unavailable | "The folder picker couldn't start. Check that PowerShell is available." |
| Worker stopped | Banner from 3.1 |
| Root changed or refreshed in another tab | Banner from 9.8 |

### 9.8 Several tabs **[Decision]**

Tabs share one session and one active root. Opening several tabs is allowed and shows no warning.

- Each tab tracks the rootId and generation it is displaying.
- Each tab learns the session's active root from `sessionActiveRootId` / `sessionActiveGeneration` in status polls: every second while scanning, every 5 seconds while idle, and when the window gets the focus. **[Decision, phase 4]** The idle poll uses the status endpoint instead of `GET /api/session`, because it also reports a lost root and a stopped worker.
- Tabs also post `{ type: "root-changed", rootId, generation }` on a `BroadcastChannel` named `local-media-viewer` after a successful pick or refresh, so other tabs react at once.
- On any 404 or 409 from a data route, the tab checks `GET /api/session` before showing an error.
- When the active root or generation differs from what the tab shows, it stops polling the old root and shows a banner: "The folder was changed in another tab." (or "The folder was refreshed in another tab.") with **Load it**. The tab never reloads by itself.
- If the carousel is open, the banner appears inside the dialog. **Load it** closes the dialog and loads the new state.

### 9.9 Sort by date and the date rail **[Decision]**

The **Sort by date** switch shows the current selection from the newest to the oldest item, with a rail of years at the right edge to jump through time. It starts off in every app session and keeps its value when the user changes folders. The viewer follows the same order.

**Until the dates are known** (6.8) the grid keeps its usual order, and the toolbar shows `Reading dates · 12,000 of 30,000` once the scan is complete, or `Dates couldn't be read. Refresh to try again.` after a failure. Then the grid switches as in 9.6, with one difference: if nobody has scrolled, it starts at the newest item.

**The rail** takes the place of the grid's scrollbar:

- A place on the rail stands for the same place in the list, so a month with many items takes more room. Each year has a label where it begins and each other month a dot. Where space is short, dots go first, then years.
- A label shows the month at the top of the grid, such as `Mar 2002`. It is the month of the first row that is wholly in view, and at the end of the list the oldest month. A second label follows the pointer.
- Clicking a year, or choosing a month by keyboard, puts that month's heading at the top. Clicking elsewhere goes to that place, and dragging scrolls along.
- Keyboard: one tab stop after the grid, `role="slider"` named "Go to date", with the month spoken in full. Up and Down move by a month, PageUp and PageDown by a year, Home and End to the ends. The grid's tab stop moves along, so Shift+Tab leads to the item at the top.
- The rail is empty when the whole list fits on the screen.

---

## 10. Carousel

### 10.1 Opening

1. Save: opener ID, grid scroll offset, rootId, generation, folderId, recursive, order.
2. Open a native `<dialog>` with `showModal()` straight away. Label it with `aria-labelledby` pointing at the filename heading.
3. Show the opener's thumbnail at once. The viewer loads it itself, from the same address as the card, so the two do not depend on each other.
4. Move focus to **Close**.
5. Announce "`<filename>`, `<position>`" in a polite live region.
6. Call `PUT /api/session/viewer {open:true}`.

### 10.2 Thumbnail priority while open

- Requests for the active item use `priority=active`; the two neighbours use `priority=neighbour`.
- While the viewer lease is valid the worker does not start priority-3 (speculative) jobs. The client renews the lease every 10 s; it expires 30 s after the last renewal, so a crashed tab cannot block work. Reading dates (6.8) pauses as well.
- The neighbours' slides are in the DOM but hidden, with only their thumbnail, so a slide change shows a picture in the next frame. Full-size neighbours are never preloaded. Adjacent videos are never preloaded.
- **[Decision, phase 3]** The original is requested 120 ms after a slide appears. Holding an arrow key down would otherwise open a file for every slide that passes.

### 10.3 Contents

| Element | Specification |
| --- | --- |
| Header | Filename (heading), relative folder, position text, **Edit** for videos (18.1), **Close** |
| Position text | `100 of 12,450`. During scanning: `100 of 145 found so far`. |
| Navigation | **Previous** and **Next** buttons at the sides, plus ArrowLeft and ArrowRight |
| Image | `<img>` of `/api/media/{id}/content`, fitted inside the dialog, never upscaled past natural size at fit. Until the original has decoded (`img.decode()`), the thumbnail is shown scaled to the fitted slide size, then the original replaces it in place. This is the "upgrade in place" step from Intend.md. Zoom controls: **Zoom in**, **Zoom out**, **Reset**. Mouse wheel zooms around the pointer. Drag pans when zoomed. Keys `+`, `-`, `0`. Zoom range: fit to 8×; the percentage shown is relative to fit, so every photo starts at 100%. Zoom resets on each slide. Browser EXIF orientation (`image-orientation: from-image`) applies. |
| Video | `<video preload="metadata" poster={thumbnail}>`, with the original or the converted stream as its source (10.8). No autoplay. The controls are described in 10.10. The video fills the stage between **Previous** and **Next** at its own proportions, so small videos are enlarged. |

### 10.4 Navigation rules

- Navigation covers the whole selection, not just loaded grid pages. Item 101 opens from item 100 even if the grid has only loaded 100 cards.
- Previous is disabled at position 1. Next is disabled at the last position. Both are disabled for a single item.
- While scanning, Next at the current end is disabled and becomes enabled when a status poll shows more items in the selection. The carousel re-checks on each poll.
- Arrow keys navigate only when the event target is not inside the video player (10.10) or a form control, the image is at fit zoom, and the event is not already handled. When the image is zoomed, arrow keys pan.
- In Edit mode (18.1) the arrow keys never change slides, and Escape leaves Edit mode instead of closing the viewer.
- Escape is left to the native dialog. In fullscreen the browser uses the first Escape to exit fullscreen, and the dialog stays open. If the key reaches the page while something is fullscreen, the viewer only leaves fullscreen.
- When a focused button becomes disabled or disappears (Next at the last item, Reset at 100%), focus moves to the dialog itself. The arrow keys keep working and a repeated Enter does nothing.

### 10.5 Page handling

- The carousel and the grid share one page cache. A page that is missing is fetched by `position`.
- When the requested position is within 5 items of a loaded page edge, prefetch the adjacent page.
- The carousel's own cache keeps only the current page and its two neighbours.

### 10.6 Rapid input

- `requestedPosition` updates on every input, separate from the displayed slide.
- **[Decision, phase 3]** Pages are stored under their position and thumbnails under their item, so a late answer can only fill the place it was asked for and needs no request number. Obsolete fetches are aborted.
- On each change: clear the previous frame, update the position text, show the filename if known, and show a loading indicator until the preview arrives. Controls stay active.
- The carousel always settles on the last requested position.

### 10.7 Releasing resources

On slide change and on close:

- Video: `pause()`, remove the `src` attribute, call `load()`. For a converted video also send `DELETE /api/media/{id}/stream`.
- Image: reset transforms. Revoke object URLs no longer referenced.
- Exactly one `<video>` element may exist at a time.

### 10.8 Choosing how a video plays, and failures

The viewer asks `GET /api/media/{id}/playback` what is inside the file. It plays the original if the container is MP4, QuickTime, 3GP, Matroska or WebM and `canPlayType()` accepts both codecs; otherwise the converted stream. **[Decision]** The browser is asked about codecs, never about the container: `canPlayType("video/quicktime")` returns an empty string in Edge and Chrome, yet H.264 and HEVC MOV files play (spike S4). For every codec in [formats.md](./formats.md) its answer agreed with real playback in both browsers.

If the original fails although it should play, the viewer tries the converted stream once. Without FFprobe it tries the original only.

| Situation | Message (navigation stays available) |
| --- | --- |
| Video cannot be played, and FFmpeg or FFprobe is missing | "This browser cannot play this video. Install FFmpeg to watch it here." |
| Video cannot be played and has no known length, so it cannot be converted | "This browser cannot play this video" |
| FFprobe cannot read the file, or the conversion fails too | "This video can't be played. The file may be damaged." |
| Copy-protected | "This video is copy-protected and can't be played here." No attempt is made: Edge and Chrome load such a file without any error and then show nothing. |
| Sound without a picture | "This file has sound but no picture." |
| `loadedmetadata` fires with `videoWidth === 0` (audio decodes, video does not: MPEG-4 Part 2, ProRes in spike S4; no `error` event fires) | Treated like an `error` event. Pause the element so the audio track does not play over a black frame. |
| Content 404 `file_unavailable` | "This file is unavailable. It may have been moved or the drive disconnected." with **Refresh** and **Change root** |
| Image decode error | "This image couldn't be displayed" |
| Thumbnail failed | Loading indicator while the original loads, then the original |
| Online-only file (422 `online_only`) | "This file is stored online only. Make it available offline in OneDrive to view it." No request for the original is made. |

`<img>` and `<video>` only report that something failed. The viewer then sends a `HEAD` request for the original: 404 means unavailable, 422 online-only, anything else a format the browser cannot show.

### 10.9 Closing

1. Close via **Close**, Escape or the dialog `cancel` event.
2. Release media (10.7) and call `PUT /api/session/viewer {open:false}`.
3. If ranks or dates became ready while open, switch the grid to that order.
4. Locate the last viewed item by `anchorId` and scroll its row into the viewport. If the last viewed item is the opener and the order did not change, restore the exact saved scroll offset instead.
5. Focus the last viewed item's card after it mounts.

**[Decision]** This replaces Intend.md's "returns to the original card". Returning to the opener would lose the user's place after browsing far through the carousel, which conflicts with Intend.md's purpose of returning "to the same place in the collection".

### 10.10 Video controls **[Decision]**

The browser's own controls do not tell the page where the pointer is on their timeline, so a preview picture needs controls of our own. They stand in the bar under the stage, where a photo has its zoom buttons.

| Control | Behaviour |
| --- | --- |
| Play, Pause | Button, a click on the picture, or Space |
| Seek bar | A click goes there. A drag goes where it ends and not before, because a converted video would start again at every place on the way |
| Preview | While the pointer is over the seek bar, or during a drag: the picture at that time (12.4) with the time under it, at most 240 × 180 pixels, kept inside the bar at both ends |
| Time | `1:01 / 1:40` |
| Volume | Mute button and a slider |
| Speed | A button showing the speed, `1×`, with a menu above it: 0.25×, 0.5×, 0.75×, Normal, 1.25×, 1.5×, 1.75×, 2×. Also `>` and `<` (Shift+. and Shift+,). The chosen speed holds for the next videos too, until the page is loaded again. The sound keeps its pitch |
| Full screen | Button, or a double click on the picture. The bar goes to full screen with the video and hides after 3 seconds without pointer or key |

- Keys while the focus is in the player: Left and Right jump 5 seconds, Up and Down change the volume, Space plays and pauses, `>` and `<` change the speed. In the speed menu the arrow keys move between speeds and Escape closes only the menu. Elsewhere in the viewer the arrow keys change slides (10.4).
- The preview is made for whole steps of 1/200 of the length, at least a second. Pictures are requested one at a time, for the latest place of the pointer. Until a picture arrives, the nearest one within 10 steps stands in. Pictures are kept until the slide is left.
- Without FFmpeg, or where no picture can be made, only the time is shown.
- The picture is the keyframe before that time, so it can be some seconds older than the place a click leads to.
- The speed button's name includes the speed shown, `Playback speed 1×`, so that voice control finds it by what is on screen.
- A converted video (12.3) is made while it plays. At a speed above what the PC converts, 1.0 to 1.4 times for 4K, it waits now and then.
- Edge and Chrome offered picture-in-picture and downloading in the menu of their own controls. Picture-in-picture remains in the right-click menu of the video.

---

## 11. Thumbnails

### 11.1 Scheduling

- Concurrency: 2 image jobs and 1 video job at once, next to 2 control jobs (scan, rank, purge), 1 dates job and 1 export (18.6). Dates have a lane of their own because they wait while a viewer is open, and would otherwise hold up a scan.
- **[Decision, phase 2]** The worker runs at below-normal process priority, which FFmpeg inherits. While previews are being made this brings a folder click (p95) from 337 ms to 243 ms, the same as with the worker suspended.
- A thumbnail job interrupted by a worker crash is tried once more, then marked failed, so one bad file cannot stop the worker repeatedly.
- Order: priority (0 to 3), then job ID.
- Priority 3 jobs are enqueued by the worker for every discovered item in discovery order, so thumbnails build up in the background.
- A thumbnail request for a queued job raises its priority to at least the requested level.
- Jobs for non-active roots or generations are cancelled before they start.
- No jobs are queued for online-only items.

### 11.2 Cache

- Key: SHA-256 of `fileDev`, `fileIno`, `sizeBytes`, `mtimeMs`, and the settings string `v1-webp-q75-360`.
- Before generating, look up the key in `thumbs.db`. Identical files reached by two paths share one entry.
- Write to a temp file in `thumbs\tmp\` (same volume), record it in the index, then rename it into place (atomic). The index also keeps a video's duration, so a cached video needs no new probe.
- A damaged index is deleted and rebuilt together with the cache.
- After each write, if the cache exceeds 1 GB, evict least recently accessed entries down to 900 MB.
- **Clear thumbnail cache** empties the index, forgets the dates of 6.8 and moves the folders of `thumbs` aside, then deletes the files one by one in the background. Deleting them all at once held up every other file access: opening a photo took 11 s after clearing 20,000 thumbnails. What a crash leaves behind goes at the next start. A worker that is just writing a thumbnail tries again when its folder is being cleared.
- **[Decision]** The cache persists between sessions and is not cleared on exit. It sits in the user's own profile with the same access permissions as the originals, and it is what makes reopening an archive fast (target P2). There is no auto-clear option in the first release. The README states where the cache lives and that it holds small copies of viewed photos.

### 11.3 Images (Sharp)

- Rotate by EXIF orientation, resize to fit inside 360 × 360 without enlargement, encode WebP quality 75.
- Animated GIF and WebP: first frame only.
- **[Decision, phase 3]** A photo that ends too early, for example after an interrupted copy, gets a preview of the part that is there. A file without any picture data fails.
- Before decoding, check the file signature (11.5). Limit input pixels to 268 million (Sharp default) and time out after 15 s. A failure sets `thumbnailState = failed`.

### 11.4 Video (FFprobe and FFmpeg)

- Probe container, codecs, picture size, field order and length with `ffprobe`. Store `durationMs` and `probe`. Timeout 10 s. A cover picture in a sound file does not count as video. With a cached thumbnail there is no probe until the video is opened.
- Bare MPEG video has no length, and the clock of a DVD file can start again in the middle: a 2-minute file then claims 26 hours. In both cases (the second is recognised by a bit rate below 50 kbit/s) the frames are counted instead, which reads the whole file. Timeout 30 s, after which the length stays unknown.
- Protection: look for encrypted entries (`encv`, `enca`, `drmi`, `drms`) in the sample tables of MP4 and QuickTime files, and for the encryption objects in the header of Windows Media files. FFprobe does not report them. Protected files and files without a picture get no thumbnail. Nothing is ever decrypted.
- Extract: seek to `min(duration × 0.10, 5 s)`. Command: `ffmpeg -nostdin -hide_banner -loglevel error -protocol_whitelist file -ss <t> -i <path> -frames:v 1 -vf scale=iw*sar:ih,setsar=1,scale=360:360:force_original_aspect_ratio=decrease -f image2pipe -c:v png -`, then encode to WebP with Sharp. Timeout 20 s. The first `scale` gives DV and DVD video, stored with narrow pixels, its real shape.
- If extraction fails, retry once at `-ss 0`. If that fails, `thumbnailState = failed`.
- Spawn with `shell: false` and an argument array. Paths come only from the catalogue. The MOV demuxer's external data references stay disabled (`enable_drefs` default 0).
- If FFmpeg or FFprobe is missing at startup, set `thumbnailState = unavailable` for videos. Video cards still appear and playback still works where the browser supports it.

### 11.5 File signatures

| Kind | Signature | MIME |
| --- | --- | --- |
| JPEG | `FF D8 FF` | `image/jpeg` |
| PNG | `89 50 4E 47 0D 0A 1A 0A` | `image/png` |
| WebP | `RIFF....WEBP` | `image/webp` |
| GIF | `GIF87a` or `GIF89a` | `image/gif` |
| MP4 | `ftyp` at offset 4, brand not `qt  ` | `video/mp4` |
| MOV | `ftyp` with brand `qt  `, or `moov`/`mdat`/`wide`/`free`/`skip` at offset 4 | `video/quicktime` |
| WebM | `1A 45 DF A3` | `video/webm` |
| Matroska | The same, with `matroska` in the first 64 bytes | `video/x-matroska` |
| AVI | `RIFF....AVI ` | `video/x-msvideo` |
| Windows Media | `30 26 B2 75 8E 66 CF 11 A6 D9 00 AA 00 62 CE 6C` | `video/x-ms-asf` |
| MPEG | `00 00 01 BA` or `00 00 01 B3` | `video/mpeg` |
| Flash | `FLV` and `01` | `video/x-flv` |
| Ogg | `OggS`, with Theora, VP8 or Dirac named in the first 4 KB | `video/ogg` |
| MXF | `06 0E 2B 34 02 05 01 01 0D 01 02 01 01` in the first 4 KB | `application/mxf` |
| MPEG-TS | `47` five times in a row, every 188 or 192 bytes | `video/mp2t` |

If the detected type is in the table, serve it with the detected MIME even if the extension disagrees. If not, return 415 `unsupported_media`. Store `detectedMime` after the first check.

---

## 12. Serving originals

### 12.1 Path safety

For every read of an original, by the worker for a thumbnail or by the server for content. A cached thumbnail is served without touching the original:

1. Resolve the media ID through the catalogue to `canonicalRootPath + relativeFolder + name`. If `isOnlineOnly` returns true, return 422 `online_only` without opening the file (6.7).
2. `fs.realpath.native` the result. It must equal the expected path, compared case-insensitively on Windows. A difference means a link or junction appeared, or the file moved: return 404 `file_unavailable`.
3. Check containment by path components, including the drive letter. `D:\Photos2` is not inside `D:\Photos`.
4. Open the file read-only, `fstat` the handle, and compare dev, ino, size and mtime with the catalogue. A mismatch returns 404 `file_unavailable`.
5. Check the signature through the open handle.

The server's thumbnail route only checks `isOnlineOnly`, for items recorded as online-only.

The client never sends a filesystem path.

### 12.2 Range handling

| Request | Response |
| --- | --- |
| No `Range` | 200, full body, `Accept-Ranges: bytes` |
| One valid range (`bytes=a-b`, `bytes=a-`, `bytes=-n`) | 206, `Content-Range: bytes a-b/size` |
| Unsatisfiable range | 416, `Content-Range: bytes */size`, no body |
| Several ranges | Ignore `Range`, respond 200 with the full body |
| Malformed `Range` | Ignore, respond 200 |
| `HEAD` | Same headers as `GET`, no body |

- **No `Content-Length` [Decision, spike S3]:** Next.js 16.5 removes `Content-Length` from every Route Handler response (`next/dist/server/send-response.js`) and uses chunked encoding. Seeking still works in Edge and Chrome: 80 of 80 seeks in a 2 GB MP4 with the index at the end of the file, median about 330 ms, because the players take the size from `Content-Range`. Media stays in Route Handlers. The client never relies on `Content-Length` or HEAD for file sizes; sizes come from the catalogue.
- Stream from the opened handle with `fs.createReadStream({ fd, start, end })`.
- Close the handle when the response finishes or the client disconnects (`request.signal` abort).
- **Check `request.signal.aborted` after the last `await` and before attaching the abort listener.** A browser cancels many range requests while seeking, often while the route is still in `open()` or `stat()`. The abort event has then already fired, a listener alone never runs, and the file handle leaks (spike S3: 9 of 9 leaks had this cause, 34 such requests in 505 after the fix). Destroy the stream at once if the signal is already aborted.
- `Content-Type` is the verified MIME. `Cache-Control: private, no-store`. `X-Content-Type-Options: nosniff`.

### 12.3 Converted videos **[Decision]**

For videos the browser cannot play (10.8). Edge and Chrome play HLS by themselves, so this needs no player library.

- The playlist lists all segments of 4 seconds from the start, worked out from the length. The player can jump anywhere, and segments are made when it asks for them.
- One FFmpeg process writes H.264 and AAC as one MPEG transport stream to a pipe. The server cuts it at the keyframes, which FFmpeg is told to place every 4 seconds. Nothing is written to disk.
- Picture: at most 1920 pixels on the longest side, square pixels, 8-bit 4:2:0, deinterlaced if the probe says interlaced. Bit rate up to 12 Mbit/s. Sound: stereo AAC, 192 kbit/s.
- Encoder: Intel graphics (`h264_qsv`) if a short test at the first use succeeds, otherwise `libx264 ultrafast`. If Intel graphics give nothing for a file, `libx264` is tried.
- At most 6 segments are kept ahead of the player and 2 behind. Then the pipe is no longer read, and FFmpeg waits.
- A request further away starts FFmpeg again at that point. MPEG-TS and MPEG files have no index, so there it starts 12 seconds early (2 for MPEG-1 and MPEG-2) and drops the rest.
- There is one conversion in the whole app. It ends when another video needs one, when the viewer leaves the video (`DELETE`), or after 30 seconds without a request. FFmpeg also ends by itself if the server dies, because its pipe closes.
- Each request checks the original as in 12.1, then FFmpeg opens it by its path.
- The original is never converted in advance, and only if the browser cannot play it.

### 12.4 Pictures for the seek bar

- `ffmpeg -noaccurate_seek -skip_frame nokey -ss <t> -i <path> -frames:v 1 -fps_mode passthrough`, scaled to at most 320 × 320 pixels, as a JPEG on a pipe. Only keyframes are decoded. This works the same for originals and converted videos, next to a running conversion.
- MPEG-TS and MPEG files have no index, and after their last keyframe there is nothing to find. Then the keyframes of the 12 seconds before are decoded and the last one is used.
- A picture takes about 0.2 s for small videos and 0.3 to 0.7 s for 4K, whatever the length of the file.
- Timeout 10 s. FFmpeg ends when the request is given up.
- Nothing is stored on the server, and the original is only read, after the checks of 12.1. Protected files get no picture.

---

## 13. Security and privacy

- Bind only to `127.0.0.1` on port `3210` by default (`MEDIA_VIEWER_PORT` overrides). The launcher opens `http://127.0.0.1:3210/`.
- Session cookie: `HttpOnly`, `SameSite=Strict`, `Path=/`, no `Max-Age` (ends when the browser session ends). Sessions are in SQLite and purged with the catalogue.
- `SameSite=Strict` means other sites cannot load thumbnails or content through `<img>` or `<video>`, and `Cross-Origin-Resource-Policy` blocks other ports on this PC. The Host check blocks DNS rebinding.
- Originals and thumbnails are never placed in `public/`.
- Logs record IDs, relative paths, error codes and timings. Never absolute paths.
- The only files the app writes outside its data folder are exports (18.8): a new name the user confirmed, in a folder chosen through the picker and checked like a root, never replacing a file, created with `wx`. API responses name the folder only by its label.
- The catalogue is deleted on clean exit and at the next launch after a crash. Thumbnails persist until eviction or **Clear thumbnail cache**.
- No outbound network requests at runtime, and no reads that would make a cloud provider download a file (6.7).

---

## 14. Performance

### 14.1 Targets (p95, reference PC)

| ID | Action | Limit |
| --- | --- | --- |
| P1 | Picker confirmation to first thumbnail painted, empty app cache | 2 s |
| P2 | Selecting an indexed folder with cached thumbnails, to first visible row painted | 200 ms |
| P3a | Carousel open to correct cached preview with controls painted | 100 ms |
| P3b | Slide change to correct cached preview with controls painted | 100 ms |
| P4 | Frame interval while continuously scrolling a populated grid at 60 Hz | 20 ms |

A placeholder does not count as a preview. Timeouts count as failures.

### 14.2 Design rules that support the targets

- Grid and tree are virtualised. No more than about 100 cards in the DOM at 1080p: 9 columns by up to 6 visible rows, 2 rows of overscan on each side, and the focused card's row.
- Fixed card sizes, so no layout shift on thumbnail arrival.
- Recursive and count queries run in the read pool.
- Thumbnail requests for visible cards are raised to priority 2. Carousel requests to 0 and 1.
- Images in cards use `decoding="async"`. Originals are never loaded into the grid.
- Exports run in the worker at below-normal priority, one at a time, and pause background thumbnails as the viewer does (10.2). They never run in the server process.

### 14.3 Measurement

- Instrument with `performance.mark` / `performance.measure` at: picker response, first card image `load` plus next animation frame, folder click, first row painted, dialog open, preview `load` plus next frame.
- Reference PC: Windows, 4+ CPU cores, 16 GB RAM, local SSD, 60 Hz display. Record hardware, browser version, viewport and cache state.
- Datasets, each flat and nested: 10,001 files and 30,000 files. Mix about 80% 12 MP JPEGs and 20% 1080p H.264 MP4. A separate stress set adds 4K clips, MOV files and a slower external drive.
- Runs: at least 20 cold starts (catalogue and thumbnail cache cleared), 100 samples per interactive action per layout and size. Warm rows and adjacent previews before cached runs. Repeat scrolling and carousel navigation during active indexing.
- Report p50 and p95 for every scenario, plus: uncached slide change, page crossing, full image decode, first playing video frame, scan duration, peak memory (server, worker, browser tab), dropped frames, outstanding jobs.
- After 1,000 slide changes: carousel cache holds at most 3 pages, one `<video>` element, no growing count of detached media elements (check with a heap snapshot).

---

## 15. Tests and release checks

### 15.1 Unit and service tests (Vitest)

| ID | Covers |
| --- | --- |
| U1 | Natural keys: `2.jpg` < `10.jpg`, leading zeros, mixed case, Unicode NFC, 25-digit runs, `Trips` < `Trips/Beach` < `Trips2` |
| U2 | Range parser: full, `a-b`, open-ended `a-`, suffix `-n`, unsatisfiable, multi-range, malformed |
| U3 | Path containment across drives, case differences, `..`, prefix collisions (`D:\Photos2`) |
| U4 | Signature sniffing for each format, extension mismatch, unknown type |
| U5 | Cursor encode/decode and stale detection on each field |
| U6 | Scanner on temp fixtures: empty folders, duplicate filenames in different folders, mixed-case extensions, access-denied folder (ACL deny), junction to outside the root, app data directory inside root |
| U7 | Rank builder: subtree intervals contiguous, local ranks dense, no gaps or duplicates |
| U8 | Media query pages: no missing or duplicate IDs across all pages in discovery and natural order, both recursion modes |
| U9 | Online-only handling with `isOnlineOnly` mocked: scanner sets `availability` and queues no jobs; server returns 422 without opening the file; a file that turns local is served and gets a thumbnail job |
| U10 | `isSupportedLocation`: UNC rejected, `Network` drive type rejected, fixed, removable and `subst` drives accepted |
| U11 | Cache clearing while the worker writes: no write fails, and every file left has its index row |
| U12 | Log lines: absolute paths replaced, files older than 7 days removed |
| U13 | Links put in place of a folder, a file or the root after the scan: refused for originals and previews |
| U14 | Every sample of [formats.md](./formats.md) through scan, probe, thumbnail and conversion: codecs, length, picture shape, segments that start at the right time; pictures for the seek bar at the start, middle and end; protected, sound-only, damaged and cut-off files; originals unchanged |
| U15 | Conversion: one FFmpeg at a time, none after leaving, given-up requests, session, CSRF and segment names; sparse keyframes and restarting clocks |
| U16 | Dates: each source and file type, dates that cannot be right, damaged data; date order in pages and months; online-only files never opened; lost root, crash, second visit, pause for the viewer |
| U17 | Loading of seek bar pictures: one at a time, latest place only, stand-ins, failures, release |
| U18 | Editing on the server: project schema and validation; target-size calculation, resolution steps and warnings; FFmpeg arguments per mode and format; destination and name checks (junction, network drive, app data, reserved names); estimate figures |
| U19 | Exports on the format samples: one cut, several cuts, cut with compression, each format; result length and sound in sync within 50 ms; size within 5 % under the target; original unchanged (hash); never overwrites; cancel and failure leave no file; leftovers removed after a crash; protected, online-only and damaged files refused; a 30-minute 4K file with progress and flat memory |

### 15.2 Component tests (React Testing Library)

| ID | Covers |
| --- | --- |
| C1 | Tree: expanding does not change selection or grid; selecting highlights and updates breadcrumb |
| C2 | Include subfolders keeps its value across folder changes |
| C3 | Card renders filename, relative folder in recursive mode, video badge formats |
| C4 | Carousel: Previous/Next disabled states at 1, last and single item; "found so far" label |
| C5 | Rapid navigation ignores late responses (fake timers, out-of-order mock responses) |
| C6 | Arrow keys ignored when focus is in the video element or image is zoomed |
| C7 | Original or converted stream for each codec and browser; the message for each kind of failure; the stream is stopped on leaving |
| C8 | Date rail: places and labels without overlaps, the month shown, keys, click on a year, drag. Month headings: rows, keys over them, no headings when the months fail |
| C9 | Video controls: play, time, jump at the end of a drag, preview with and without FFmpeg, keys, sound, speed menu and its keys, speed kept for the next video |
| C10 | Edit mode: entering and leaving, the discard question, keys, sections by pointer and keyboard, times typed in, compress panel figures and warnings, export dialog states, progress, cancel |

### 15.3 Browser tests (Playwright, picker stubbed)

| ID | Covers | Source |
| --- | --- | --- |
| E1 | All four rows of the fixture table in 9.4, including both `001.jpg` files shown with their folder | Intend release checks |
| E2 | Large archive: first cards appear before scan completes; scroll and change folders during scan | Intend |
| E3 | Switch roots mid-scan; no item, folder or count from the old root ever appears afterwards | Intend |
| E4 | Carousel across 100/101 in both directions with an image and a video at the boundary; counter text; first and last items; single-item folder; navigating past a broken file | Intend, tech step 5 |
| E5 | From item 95, send 20 Next presses within 500 ms; carousel shows item 115, no stale frame, no audio playing | tech step 5 |
| E6 | Seek in a long video, move to an image, close: audio stopped, the last viewed item's card focused and in view | Intend, 10.9 |
| E7 | Scan finishes while carousel is open: order stays fixed until close, then grid reorders and the last viewed item stays in view | Intend, tech |
| E8 | Refresh restores selected folder; refresh after deleting that folder selects root with notice | Intend |
| E9 | File deleted after scan: carousel shows unavailable message; drive removed: banner with Refresh and Change root | Intend |
| E10 | MPEG-4 Part 2 MP4 and ProRes MOV, which the browser cannot play, are converted; a non-video `.mp4` shows a message and navigation works | Intend, spike S4 |
| E11 | Range requests from the browser: seeking issues 206 responses; every file handle is closed after the browser closes, including requests cancelled before streaming starts | tech step 3, spike S3 |
| E12 | Security: wrong Host rejected; POST without CSRF token rejected; cross-origin page cannot load a thumbnail | tech |
| E13 | Escape in video fullscreen exits fullscreen only; second Escape closes the dialog | Intend |
| E14 | Screen reader announcements present in the live region on open and each slide change | Intend |
| E15 | Open item 1, move to item 40, close: item 40's card is focused and in view. Open and close without moving: original scroll offset restored exactly | 10.9 |
| E16 | Two tabs: change root in tab A; tab B shows the "changed in another tab" banner within 1 s (BroadcastChannel) and without it (poll, within 6 s); no error messages; **Load it** shows the new root. Repeat with the carousel open in tab B, and with Refresh instead of a root change | 9.8 |
| E17 | Online-only items (mocked attribute): "Online only" card, no thumbnail request, carousel message, count in status text | 6.7 |
| E18 | Accessibility: axe on every screen in both themes, every task with the keyboard only, 200% zoom, emulated high contrast | Brand 11 |
| E19 | **Clear thumbnail cache** during a scan: no errors, cards load again | 11.2 |
| E20 | A whole run leaves no absolute path in the log (checked after the last test) | 4.1 |
| E21 | Every sample of [formats.md](./formats.md), one after the other with **Next**: picture, sound, a jump forwards and back; messages for the others. No FFmpeg left after closing, quick skipping, or losing the page | 10.8, 12.3 |
| E22 | Sort by date: newest first, each month under its heading; rail by click, drag, wheel and keyboard; viewer in date order; other folders and Refresh; axe in both themes | 9.9 |
| E23 | Seek bar: the picture follows the pointer and stays on the screen at both ends; click and drag; keyboard; full screen. Speed: menu, Escape, the video plays twice as fast, axe with the menu open | 10.10, 12.4 |
| E24 | Edit a video: remove two sections, preview jumps over them, export into a folder of the root, the result plays and appears in the grid after closing; cancel an export; axe and 200 % zoom in Edit mode | 18 |

### 15.4 Manual and environment checks

| ID | Check |
| --- | --- |
| M1 | Real Windows picker smoke test: dialog appears in front, cancel returns 204, non-ASCII path works, network drive rejected |
| M2 | Archive unchanged: hash every file (content, size, mtime) and list all names before and after a full scan plus viewing session. NTFS last-access times are excluded. `npm run check:session` does this with an automatic session, `npm run check:archive` around a session of your own. |
| M3 | Offline: disconnect the network, run a full session, confirm no outbound connections (Resource Monitor or a firewall log). `npm run check:session` watches the connections of the app and its page; the disconnected run stays manual. |
| M4 | Missing FFmpeg: images work, videos show generic cards and play where supported. `npm run check:session -- <folder> --without-ffmpeg` |
| M5 | Performance runs from 14.3 for both sizes, results recorded in `docs/perf-results.md` |
| M6 | Real OneDrive folder with online-only files, network disconnected: full scan and browsing; afterwards every placeholder is still online-only in Explorer and OneDrive shows no download activity. Make one file available offline mid-session and confirm it then opens. `npm run check:archive` lists the number of online-only files and any that changed. |
| M7 | Archive check with exports: `npm run check:archive` before and after a session with three exports lists the three new files and nothing else changed |

---

## 16. Delivery plan

| Milestone | Contents | Exit criteria |
| --- | --- | --- |
| 1. Root and tree | Launcher, session/CSRF, picker, path validation, scanner with online-only detection, folder tree, status polling | U1, U3, U6, U9 (scanner part), U10, C1, M1 |
| 2. Grid | Media queries in both orders, ranks, virtual grid, thumbnail worker and cache. Measure P1 here; if it fails on the reference PC, add a preview step from the embedded JPEG thumbnail (see 17, item 6). | U5, U7, U8, C2, C3, E1, E2, E3, E17 (grid part) |
| 3. Viewer and streaming | Carousel, image zoom, thumbnail-to-original upgrade, video player, range streaming, signatures | U2, U4, U9, C4 to C6, E4 to E7, E10, E11, E13 to E15, E17 |
| 4. Hardening | Refresh, root changes, multi-tab handling, unavailable files, junctions outside root, security headers, cache clear with size, README cache note | E8, E9, E12, E16, M2 to M4, M6 |
| 5. Performance | Instrumentation, datasets, measurement runs, fixes | M5 meets 14.1 |
| 6. Video editing | Spikes of 18.11; Edit mode, state and timeline; Cut; Compress with the estimate; export job, pipeline, progress, cancel and cleanup; destination picker and checks; docs | U18, U19, C10, E24, M7; all earlier tests still pass |

---

## 17. Resolved questions

These were open after the first draft. Each is now decided and reflected in the sections listed.

| # | Question | Decision | Why | Sections |
| --- | --- | --- | --- | --- |
| 1 | OneDrive online-only files | Detect with `GetFileAttributesW`, list them as "Online only", never read their contents, recheck before every read | Windows 11 backs up Pictures to OneDrive by default. Skipping them hides photos without explanation; reading them downloads the archive and fails offline. | 1.1, 3.2, 4.2, 6.1, 6.7, 8.2 to 8.4, 9.2, 9.5, 10.8, 11.1, 12.1, U9, E17, M6 |
| 2 | Where Close returns | To the last viewed item. The exact scroll offset is restored when the user did not move. | Returning to the opener loses the user's place after browsing far, which conflicts with Intend.md's stated purpose. Same implementation cost. | 10.9, E6, E7, E15 |
| 3 | Network drives | Rejected in the first release with a clear message. Rules isolated in `isSupportedLocation`. | Performance targets assume local storage. Network shares add disconnect and path-safety cases. NAS support is the first candidate for the next release. | 5.3, 9.7, U10 |
| 4 | Several tabs | Allowed, no warning. Tabs detect a root change or refresh and offer **Load it**. | A warning annoys users and does not prevent the problem. Detection uses existing polls plus a `BroadcastChannel`. | 8.2, 8.3, 9.7, 9.8, E16 |
| 5 | Clearing thumbnails on exit | No. Cache persists, manual clear shows its size, README documents the location. | The cache has the same access permissions as the originals and is needed for target P2. A temporary-cache launcher option can be added later if wanted. | 8.2, 9.1, 11.2 |
| 6 | "Useful previews first, upgrade in place" | Placeholder, then 360 px thumbnail, then the original in the carousel shown over the scaled thumbnail. No embedded-JPEG preview step unless P1 fails in milestone 2. | Sharp makes a 360 px thumbnail from a 12 MP JPEG in tens of milliseconds, well inside the 2 s budget. Embedded previews add a dependency, a second cache entry and often wrong rotation. | 10.3, 16 |
| 7 | Where exports may be saved | Any folder the user picks, inside the root or not, as a new file that never replaces another | The user's choice. The grid shows files saved inside the root after a Refresh. | 1.1, 13, 18.8 |
| 8 | Saving a cut-only video | A choice: **Exact** (encoded again, default) or **Keep original quality** (copied, the start moves to a keyframe), the latter only when the start or end is removed | The user's choice. Exact matches what was chosen on the timeline; copying keeps every bit but not the exact frame. Copied joins went out of sync in the spike, so copying is for trimming only. | 18.4, 18.6 |
| 9 | Output formats | The export dialog asks: MP4 H.264, MP4 H.265, WebM VP9, or the original format when copying | The user's choice, with MP4 H.264 as the default from video-edit-intend.md. | 18.6 |
| 10 | Hardware encoding | Two-pass software for a target size; hardware, when found, without one; software as fallback | The user's choice. Two passes hit the size (1.5 to 2.7 % under in a test); hardware is faster but misses it by more. | 18.6 |

Intend.md still says Close returns to the original card. Update it to match decision 2 so the two documents agree.

---

## 18. Video editing **[Decision]**

From [video-edit-intend.md](./video-edit-intend.md). This release has two tools: **Cut** (remove sections) and **Compress** (a target file size), and an export that writes a new file in a chosen format. Everything else in section 7 of that document is left for later, but the design below has a place for it (18.10).

Rules that hold throughout:

- The original is only ever read, as in 12.1. Edits are a list of operations in the browser until **Save as…**, and the export writes a new file.
- An export never replaces a file. The app still never renames, moves or deletes anything in the user's folders.
- One FFmpeg run makes the output (two for a target size, 18.6), straight from the original. No intermediate video files.
- Editing needs FFmpeg and FFprobe. Without them the **Edit** button is disabled with the title "Editing needs FFmpeg".

### 18.1 View mode and Edit mode

- Videos open in View mode as in section 10. The top bar of the viewer gets an **Edit** button left of **Close**, for videos only.
- **Edit** is disabled, with the reason as its title, for online-only, copy-protected, sound-only and damaged files (10.8), and while the video is not ready to play.
- Edit mode keeps the viewer open and replaces its contents:

| Area | View mode | Edit mode |
| --- | --- | --- |
| Top bar | Name, folder, position, **Edit**, **Close** | "Editing" and the name, **Cancel**, **Save as…** (opens the export dialog, 18.6) |
| Stage | Video, Previous and Next | Video only. Previous, Next and the arrow keys for slides are off |
| Under the stage | Video controls (10.10) | Video controls, then the tool bar with the hint "Choose Save as… to save the result as a new video. The original stays as it is.", the panel of the chosen tool, and the timeline (18.3) |

- **Cancel**, Escape, **Close** and any other way out of Edit mode ask first when something has changed: a modal dialog over the viewer, "Discard your changes?", with **Discard** and **Keep editing** (focused). Without changes they leave at once. Escape first closes whatever is open inside Edit mode (a menu, the export dialog), and in a time field first takes back what was typed.
- While there are changes or an export runs, leaving the page asks through `beforeunload`.
- The grid order stays fixed while editing, as it does while the viewer is open (10.9). The carousel lease (10.2) stays on, so background thumbnails wait.
- Leaving Edit mode returns to View mode on the same video, at the same place.

### 18.2 Editing state

- One state object per editing session, in a `useReducer` in the editor. Every change is an action, and the state is replaced, never changed in place. Undo and redo can later keep a list of past states without changes elsewhere.
- What is saved and sent to the server is the **project**, plain JSON with a version, checked with zod on both sides:

```json
{
  "version": 1,
  "mediaId": "m_...",
  "operations": [
    { "type": "cut", "remove": [{ "startMs": 12000, "endMs": 31500 }] },
    { "type": "compress", "targetBytes": 25000000 }
  ]
}
```

- Each operation type appears at most once, and the pipeline (18.6) decides the order, so a project means the same whatever order the user worked in.
- Export settings (format, cut mode, folder, name) are not part of the project. They belong to one export.
- "Has changes" means the project has operations, compared with the empty project.

### 18.3 Timeline

- Across the full width under the tool panel: a strip of pictures from the video, a playhead, the sections, and their handles.
- Pictures come from the seek bar route (12.4). As many as fit at 16:9 and 48 px high, at evenly spaced times. They are asked for one at a time, those in view first, and kept until Edit mode ends. Until one arrives its place stays empty.
- Clicking the strip moves the playhead there. Pointing at it shows the time.
- Removed sections are shown darkened with the label "Removed", the selected section with a 2 px `--viewer-text` outline, and the rest as it is (brand 8.4).
- Each section has a start and an end handle. A handle is a `role="slider"` named "Start of section 2" or "End of section 2", with the time as its value. Dragging moves it; Left and Right move it by a frame (1/30 s if the frame rate is unknown), with Shift by a second.
- The times shown are those of the original video. Under the timeline: "Original 3:45 · Result 2:10".

### 18.4 Cut tool

- **Remove a section** adds one at the playhead, 5 seconds long or to the end, and selects it. **[Decision]** Less than a second before the end it takes the last 5 seconds instead. A section can also be made by dragging across the strip.
- A list under the tool bar shows each section with its start and end as editable times (`m:ss.s` or `h:mm:ss.s`), its length, and **Restore**, which takes it out of the list.
- Sections are kept in time order. Sections that touch or overlap become one; while a handle is dragged, once it is let go.
- At least one second must remain. At most 100 sections. Times outside the video are refused with the reason next to the field.
- **Preview result** (a switch): playback jumps over removed sections, checked on every frame with `requestVideoFrameCallback`, so one or two frames of a section can show. Seeking into a removed section goes to its end. The picture stops for under 60 ms at a jump. With a converted video (12.3), a jump past the segments already made starts the conversion again there, and the picture stops for about 0.7 s (spikes.md S9).
- **Cut mode**, for exports without a target size:
  - **Exact** (default): every cut lands on the frame chosen. The video is encoded again in high quality (18.6).
  - **Keep original quality**: video and sound are copied without encoding. **[Decision]** Only when one continuous part remains, that is when sections are removed only at the start and the end. The start moves to the nearest keyframe, by at most half the distance between keyframes, which depends on the camera. The timeline shows where it will be. The end can be a frame or two later. With a section removed in the middle the choice is disabled, with the note "Only for removing the start or the end. Removing a part in the middle needs Exact." Copied joins drift out of sync by 60 to 300 ms each (spikes.md S7).

### 18.5 Compress tool

- **Target size** in MB, where 1 MB is 1,000,000 bytes, as messaging apps and upload limits count it. Empty means no target.
- The panel shows, for the original and the result: file size, resolution, video bitrate, sound bitrate, and the estimated compression in percent. The figures come from the server (`POST /api/exports/estimate`), so the panel and the export use the same calculation. They update when the cuts or the target change.
- Calculation for a target of `B` bytes and a result of `D` seconds (after cuts):
  - Total bitrate `T = B × 8 × 0.97 / D`. The 3 % is for the container. Measured with two-pass libx264: 1.5 to 2.7 % under the target for 2, 4 and 8 MB. Through the export runner on a generated 8 s clip with a 600 KB target (U19): libx264 0.9 %, libx265 1.8 %, libvpx-vp9 8.8 % under.
  - Sound: AAC stereo, 128 kbps, or 96 kbps when `T` is below 1 Mbps. Opus for WebM at the same rates.
  - Video bitrate `V = T − sound`.
  - Resolution: the original, unless the video bitrate gives fewer than 0.035 bits per pixel per frame. Then the next step down from 2160, 1440, 1080, 720, 540, 480, 360 lines (on the shorter side) that reaches it. Never larger than the original. The aspect ratio stays, with even numbers.
  - The threshold comes from two-pass libx264 on generated video (spikes.md S8). It is used for H.265 and VP9 too, which were not measured. It is checked against real footage before release (U18).
- Warnings, shown in the panel and again in the export dialog:
  - Target at or above the expected size without compression: "This is already smaller than the target. Compressing would only lose quality." Export then ignores the target.
  - Resolution lower than half the original, or below 0.05 bits per pixel at 360 lines: "The video will look noticeably worse at this size."
  - Video bitrate below 150 kbps: "This size is too small for a video of this length. The smallest useful size is about 7 MB." Export is refused until the target or the cuts change.
- A target size always means encoding, so the cut mode is Exact.

### 18.6 Export

**The export dialog** (a modal over Edit mode) asks for:

| Field | Values | Default |
| --- | --- | --- |
| Format | MP4, H.264 and AAC · MP4, H.265 and AAC · WebM, VP9 and Opus · Original format without encoding (only with **Keep original quality**, 18.4, and then the only one) | MP4, H.264 and AAC; Original format with **Keep original quality** |
| Folder | Shown as the path inside the root (`Trips/Beach`), or as the folder name and drive (`Videos (C:)`) outside it. **Change folder** opens the folder picker (5.2) | The original's folder |
| Name | Text, with the extension of the format shown after it and not editable | `<original name> (edited)`, or `(edited 2)` and so on if taken |

- Under the fields: result length, estimated size, estimated time, and the warnings of 18.5. **[Decision]** When the time is over an hour: "Saving will take about 3 hours. A smaller picture (Compress) or another format may be faster." The time comes from the speeds measured on the reference PC (spikes.md S8) and is rough.
- **Save** checks name and folder on the server first (18.8) and shows any problem next to the field.
- While it runs the dialog shows a progress bar with percent, "Elapsed 0:42 · About 1:10 left" (the estimate appears after 3 seconds), and **Stop saving**. Closing the dialog, Escape or **Stop saving** asks "Stop saving? The unfinished file is deleted." with **Stop** and **Keep saving**.
- When done: "Saved as clip (edited).mp4 in Trips/Beach" with **Done**, which leaves Edit mode without asking. If it failed: the reason in plain words, **Try again** and **Close**.

**Where it runs.** `POST /api/exports` checks the request and adds a `queued` row to `exports` (4.2). The worker takes queued exports one at a time, next to its job lanes (11.1), and runs them whatever the root, generation or viewer lease. One export at a time in the whole app: another request gets 409 `export_busy`. Progress is written to the `exports` row every 500 ms, and the dialog reads it every 500 ms through `GET /api/exports/{id}`. Each of these reads renews the export's lease. If no one asks for 30 seconds (the tab was closed), the worker stops the export as if cancelled.

**The pipeline.** The worker turns project and settings into one FFmpeg command, in fixed stages. Each operation adds only to its own stages (18.10):

| Stage | This release | Later, for example |
| --- | --- | --- |
| 1. Time: which parts of the original, in what order | Cut: the kept ranges | Speed, merging |
| 2. Picture: video filters | Scale from Compress | Crop, rotate, colour, text |
| 3. Sound: audio filters | (none) | Volume, music |
| 4. Encoding: codecs, bitrates, container | Compress, export format | Presets |

- **Encoded exports**: the kept ranges become `trim` and `atrim` pairs joined by the `concat` filter in one `-filter_complex`, followed by the picture filters. Both streams are cut by the same times, so they stay in sync. Measured on a 60 s sample with three kept ranges: video and sound both exactly 34.5 s.
  - With a target size: two-pass libx264, libx265 or libvpx-vp9 at the bitrate from 18.5, with the same presets as below (medium; `cpu-used 4` for VP9, not measured in two-pass). Pass 1 writes no video, only its log file.
  - Without: libx264 CRF 18 preset medium, libx265 CRF 18 preset medium, libvpx-vp9 CRF 28 with `-b:v 0 -deadline good -cpu-used 4 -row-mt 1`. All three gave the same VMAF on generated video, within 0.2 points (spikes.md S8). If the worker found a hardware encoder at start (below), H.264 and H.265 use it instead, with the software encoder as the fallback if it fails before writing its first frame. **[Decision]** Not "in the first second": `trim` decodes the original from its start, so when the beginning is cut away the encoder may get its first frame only after many seconds. Measured: Quick Sync refuses a 16 x 16 picture when it opens, and the export then finishes with libx264 (U19). Quick Sync: `h264_qsv -global_quality 21` and `hevc_qsv -global_quality 20`, preset medium. On generated video they scored up to 2 (H.264) and 3.2 (H.265) VMAF points below the software settings, at 5 to 8 times the speed (spikes.md S8).
  - Sound as in 18.5 when compressing, otherwise AAC 192 kbps (Opus 160 kbps for WebM), always stereo. Only the first sound track. No subtitles, and no chapters, whose times would be wrong after cuts. Rotation is applied to the picture. MP4 files get `-movflags +faststart`, so they start playing before they are fully read.
- **Keep original quality** (one kept part, 18.4): an `ffconcat` list names the original once, with `inpoint` and `outpoint`, read with `-f concat -c copy`. The original is opened a second time only for its details (`-map_metadata 1`). MTS and M2TS are written with 192-byte packets, as AVCHD cameras do. One run, no parts written. Both points count in the file's own clock (MPEG-TS files start at about 1.4 s). `inpoint` is the keyframe's display time for MP4, MOV, M4V, 3GP, MKV and WebM, and 1 ms before the keyframe's decoding time for MTS and M2TS, where the concat demuxer would otherwise drop the keyframe. Measured on generated samples in all nine: 0.1 to 0.3 s, video and sound within 1 ms (spikes.md S7). Through the export runner on every copyable format sample (U19): the part starts on the keyframe and ends two or three frames after `outpoint`. With B-frames the picture starts up to 80 ms after the sound, which then begins with the sound from just before the keyframe, so the two stay in sync. Other containers are encoded.
- `-map_metadata 0` keeps the recording date in the header, so the new file sorts next to its original in date order (6.8).
- **Hardware encoders**: at start the worker tries a one-frame encode with `h264_qsv` and `hevc_qsv`, and remembers those that work. FFmpeg lists encoders whether the hardware is there or not. **[Decision]** Only Quick Sync is used: it is the only one with measured settings. NVIDIA (`nvenc`) and AMD (`amf`) encoders could not be tried on the reference PC, so those PCs encode in software. Hardware is never used for a target size: its single pass misses the size by more.
- FFmpeg runs at the worker's below-normal priority (11.1), with `-progress pipe:1`. Percent is `(finished passes + out_time / D) / passes`. The remaining time is `elapsed × (1 − p) / p`.
- Decoding stays in software. Memory stays flat: FFmpeg reads the original as a stream.

### 18.7 Cancelling, failures and cleanup

- **Cancel**: `DELETE /api/exports/{id}` marks the row. The worker kills FFmpeg and its children, deletes the unfinished file and the pass logs, and sets the row to `cancelled`. The dialog waits for that before it closes.
- **Failure**: the same cleanup, the row becomes `failed` with a code. FFmpeg's own messages go to the log with paths replaced (4.1), never to the page.
- **Crash**: the launcher deletes the catalogue at start (4.1), so the `exports` rows are gone after a crash. **[Decision]** Each export therefore also writes `exports\<id>\job.json` with the path of its unfinished file before FFmpeg starts. When the worker starts, it deletes every file named in a `job.json` (only names ending in `.lmv-export`), then the folders. If the worker alone crashed, it also marks `running` and `queued` rows as `failed` (`interrupted`).
- FFmpeg runs in `%LOCALAPPDATA%\LocalMediaViewer\exports\<id>\`, so its pass logs and the `ffconcat` list are written there. The folder is deleted with the export.

### 18.8 Files and folders

- **Destination check** (when chosen and again at the start of the export): the same rules as a root (5.3): it exists, is a folder, is on a supported local drive, and resolves to itself (no junction or link on the way). It must not be inside the app's data folder. The server writes and deletes a small test file to check that it can write there.
- **Name check**: 1 to 200 characters; none of `\ / : * ? " < > |` or control characters; not ending in a dot or a space; not a reserved Windows name (`CON`, `PRN`, `AUX`, `NUL`, `COM1` to `COM9`, `LPT1` to `LPT9`). Codes: 422 `invalid_name`, 422 `destination_unavailable`.
- **Space**: the drive needs the estimated size plus 10 % and 100 MB free, or 422 `not_enough_space`. For Exact without a target the estimate is the original's bitrate × result length.
- **Never overwrite**: a name that exists returns 409 `file_exists`, and the dialog offers the next free one. The export writes to `.<name>.<exportId>.lmv-export` in the destination folder, on the same drive, so the last step is a rename and not a copy. At the end it creates the final name with the `wx` flag (fails if a file appeared meanwhile), then renames the unfinished file over that empty placeholder. If `wx` fails, it takes the next free name and reports it.
- The scanner ignores files ending in `.lmv-export` (6.1).
- **The original** is opened read-only and checked as in 12.1 (dev, ino, size, mtime) at the start of the export. The output can never be the original: it is a new name, created with `wx`.
- **The grid**: when the destination is inside the active root, a Refresh (6.5) starts as soon as the viewer closes, and keeps the place in the grid as usual. While the viewer is open its order stays fixed (10.9), so the new file appears after closing. Outside the root nothing is refreshed.
- The server holds the chosen folder as an `export_destinations` row (`id`, `sessionId`, absolute path, label). Pages only see the id and the label (13).

### 18.9 Routes

| Method and route | Result |
| --- | --- |
| `POST /api/exports/destination` | Body `{ mediaId, startAt?: destinationId }`. Opens the folder picker (5.2) titled "Choose where to save the video", with the new-folder button, in `startAt` or else the original's folder. 201 `{ destinationId, label, insideRoot }`, 204 on cancel, 409 `picker_busy`, 422 `destination_unavailable`, 500 `picker_unavailable` |
| `POST /api/exports/check` | **[Decision]** Body `{ mediaId, format, destinationId?, name? }`, for the dialog's Folder and Name fields. Without `name`: 200 `{ fileName, label, insideRoot }` with the first free default name (`clip (edited).mp4`, then `(edited 2)`). With `name`: that name checked; 409 `file_exists` carries the next free `fileName`; 422 `invalid_name`, `destination_unavailable`. Without `destinationId`: the original's folder |
| `POST /api/exports/estimate` | Body `{ project, format, cutMode }`. 200 with original and result: `bytes`, `width`, `height`, `videoBitrate`, `audioBitrate`, `durationMs`, plus `compressionPercent`, `warnings` (`already_small`, `quality_low`, `too_small`, `long_export`), `smallestUsefulBytes` and `seconds`. 422 `edit_invalid` |
| `GET /api/media/{id}/keyframe?near=<ms>` | **[Decision]** The keyframe nearest to a time, where a copied trim would start (18.4): 200 `{ ms }`. FFprobe reads only about 10 s around the time (`-read_intervals`), so long files stay fast. 422 `not_editable`, other errors as for `frame` |
| `POST /api/exports` | Body `{ project, format, cutMode, destinationId?, name }`; without `destinationId` the original's folder. 202 `{ exportId, fileName }`. 409 `export_busy` or `file_exists` (with the next free `fileName`); 422 `edit_invalid`, `invalid_name`, `destination_unavailable`, `not_enough_space`, `target_too_small`, `not_editable`, `video_tools_unavailable`; other errors as for `content` |
| `GET /api/exports/{id}` | `{ state, percent, elapsedMs, remainingMs, fileName, label, insideRoot, errorCode }`. `errorCode` after a failure: `file_unavailable` (the original changed or is gone), `destination_unavailable`, `not_enough_space`, `export_failed`, `interrupted`. `fileName` is the final name, which differs from the one asked for if that was taken meanwhile (18.8). Renews the lease (18.6) |
| `DELETE /api/exports/{id}` | Cancels. 202, then the state becomes `cancelled` |

All are session-bound and need the CSRF token for POST and DELETE (8.1). An export belongs to the session that started it.

### 18.10 Modules and adding a tool

```
src/shared/editing/        project.ts (schema, operations and their registry), ranges.ts,
                           formats.ts (export formats, cut modes, copyable containers)
src/features/editor/       EditMode, editing state (reducer), Timeline, ToolBar, ExportDialog
src/features/editor/tools/ one folder per tool: cut/, compress/ (panel and toolbar entry)
src/server/editing/        operations.ts (each operation's stages), pipeline.ts (FFmpeg arguments),
                           encoders.ts (settings and speeds), targetSize.ts, estimate.ts,
                           source.ts (facts from the probe), destination.ts (folder and name
                           checks), keyframes.ts, exports.ts (the exports table),
                           requests.ts (what the routes share)
src/worker/exports.ts      runs an export: FFmpeg, progress, cancel, cleanup, hardware check
src/app/api/exports/       routes of 18.9
```

- Every operation implements one interface in `src/shared/editing`: its `type`, a zod schema, `validate(info)`, and a short description for the export summary. The server side adds `contribute(stage, plan)`, called for each stage in order. Cut adds to stage 1 (the kept parts). Compress decides the picture size in stage 2 and the bitrates that stage 4 uses. The registry lists the operations; the pipeline, the state and the export only go through it.
- The UI side of a tool is a panel and a toolbar entry registered in `src/features/editor/tools/`. The tool bar shows what is registered.
- Playback in Edit mode uses the viewer's player and controls (10.8, 10.10). Timeline pictures use the seek bar route (12.4).
- **Adding a tool** (for example rotation): add `rotate` to the registry with its schema and validation; add its stage contribution on the server (a `transpose` filter in stage 2); add its panel. The pipeline, the export, the state and the other tools do not change. A new operation type raises the project `version` only if an old project would now mean something else.
- Not built now (video-edit-intend.md 7): crop, rotate, merge, audio work, music, speed, filters, overlays, subtitles, transitions, undo and redo, batches, saved projects and presets.

### 18.11 Limits and checks before building

- One export at a time. The viewer can play other videos meanwhile, but both use the CPU, so a converted video (12.3) may stall during an export.
- Exports of 4K are slow on the reference PC. Worked out from generated, grainy video: 30 minutes of 4K take about 4 hours with two-pass libx264, 9.5 hours with two-pass libx265, and 1 hour with Quick Sync (spikes.md S8). The dialog shows the estimate before starting.
- Only the first sound track, no subtitles, and HDR becomes flat SDR when encoded, as in 12.3 (unverified).
- **Spikes done** (spikes.md S7 to S9): copy cutting, Quick Sync settings, the resolution threshold, 4K speed, preview jumps. The user chose generated video for them, so their figures are rough estimates until checked with real footage.
- VP9 is the slowest format to export: 5 to 10 frames per second at 1080p on generated video, against 10 to 12 for H.264.

---

## 19. References

- [Intend.md](./Intend.md), product intent
- [video-edit-intend.md](./video-edit-intend.md), requirements for video editing
- [tech.md](./tech.md), technical design
- [brand.md](./brand.md), visual style, wording and screen structure
- [Next.js Route Handlers](https://nextjs.org/docs/app/getting-started/route-handlers)
- [Windows Forms FolderBrowserDialog](https://learn.microsoft.com/en-us/dotnet/api/system.windows.forms.folderbrowserdialog)
- [MDN guide to HTTP range requests](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Range_requests)
