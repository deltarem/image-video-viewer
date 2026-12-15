# Local Media Viewer | Technical design

This design implements the browsing behaviour in [Intend.md](./Intend.md). It assumes a single Windows desktop session with a local disk or attached drive. Run the app as the signed-in user.

## Architecture

Run one Next.js application on the loopback interface. React owns the dashboard. Next.js App Router Route Handlers use the Node.js runtime for filesystem access and streaming. A separate local Node.js worker handles scans and thumbnail jobs so that CPU-heavy work does not delay navigation or playback. Both processes share a local SQLite catalogue.

| Concern | Proposed choice | Responsibility |
| --- | --- | --- |
| UI | React, TypeScript, Next.js App Router, CSS Modules | Dashboard shell, split layout, tree, grid and viewer |
| Data fetching | TanStack Query | Poll progress, page through results and discard stale queries |
| Rendering | TanStack Virtual | Render visible grid rows with a small overscan margin |
| Local API | Next.js Route Handlers with Node.js | Session checks, folder picker, catalogue queries and byte streams |
| Index | SQLite via better-sqlite3 | Store folder relationships, media metadata, scan state and queued jobs |
| Images | Sharp | Apply orientation, resize and encode WebP thumbnails |
| Video | FFprobe and FFmpeg | Read length and codecs, extract a representative still frame, and convert videos the browser cannot play while they are watched |
| Tests | Vitest, React Testing Library and Playwright | Service tests, component behaviour and browser workflows |

Use a supported Node.js LTS release compatible with the chosen Next.js and native packages. Pin versions in the lockfile. Install FFmpeg and FFprobe locally and verify them at startup. If unavailable, retain image browsing and direct video playback with a generic video card. FFmpeg is a separate program that the user installs; it is not part of the app. Builds with H.264 encoding (x264) are under the GPL.

## Selecting a root

**Choose root folder** sends a same-origin POST to the local server. Launch a fixed, bundled PowerShell script in STA mode using Windows Forms FolderBrowserDialog. The script runs in the interactive desktop session, disables folder creation and returns a structured result containing the selected path or cancellation. Start it with an argument array and shell execution disabled. Never build a command from request data. Allow one open picker at a time.

The server resolves the path, verifies that it is a readable local directory and creates a random root ID. Commit the switch only after validation. Cancellation returns 204 and preserves the active catalogue. The client receives a display name and opaque IDs. Keep absolute paths server-side.

This design needs a local interactive process. A remote Next.js deployment would open the picker on the wrong machine. Isolate the picker behind a FolderPicker interface so another operating system can supply its own implementation.

## Suggested source layout

| Path | Contents |
| --- | --- |
| `src/app/page.tsx` | Dashboard shell and client entry point |
| `src/app/api/` | Route handlers for roots, folders, media and streams |
| `src/features/browser/` | MediaDashboard, RootPicker, FolderTree, Breadcrumbs and MediaGrid |
| `src/features/viewer/` | MediaCarouselDialog, useCarousel, ImageViewer and VideoPlayer |
| `src/server/` | Session checks, path validation, SQLite repositories and range handling |
| `src/worker/` | Scanner, job queue, thumbnail generators and cancellation |
| `src/shared/` | API types and request validation schemas |
| `scripts/` | Windows picker and launcher for the server and worker |

## Catalogue and scan lifecycle

Keep the database and thumbnail cache under the current user's local application data directory, outside the archive. Exclude application data from scans even if a parent directory is selected.

| Table | Essential fields |
| --- | --- |
| roots | id, sessionId, canonicalPath, activeGeneration, status, skippedCount |
| folders | id, rootId, generation, parentId, name, relativePath, sortKey |
| media | id, rootId, generation, folderId, name, kind, sizeBytes, mtimeMs, durationMs, thumbnailState, sortKey |
| jobs | id, rootId, generation, mediaId, type, priority, state, attempts |

Index folders by root, generation and parent. Index media by root, generation, folder and sort key. Enforce unique relative folder paths per generation and filenames per folder. Use short transactions and SQLite WAL mode.

1. Insert the root folder immediately. Walk directories asynchronously in breadth-first order with bounded concurrency. Skip links, junctions and other reparse points. Record empty folders and continue after individual access failures.
2. Match extensions case-insensitively against the formats in the product document. Insert metadata in small batches. Keep duration optional so probing never blocks discovery.
3. During scanning, page by increasing insertion ID. Poll status and child folders every second. Request newly available pages when the user reaches the current end. A temporary end of results does not imply scan completion.
4. On completion, switch to natural relative-folder and filename sort keys with ID as the final tie-breaker. Retain discovery-order cursors for the open carousel until it closes. Invalidate other provisional cursors. Locate the visible anchor by ID and reload its surrounding page. Freeze the viewer order while it is open and apply the final sort on close.
5. Resolve recursive selections with a recursive SQLite query over parent IDs. Direct mode filters by folder ID. Include root, generation, folder, recursion setting and ordering mode in query keys and cursors.
6. Refresh starts a new generation. Restore the selected relative folder when rediscovered, otherwise select the root after completion. On root changes, cancel old jobs, abort requests and reject late results by generation and root ID. Remove retired catalogue rows.

## Local API contract

All routes use the active session. Bind every folder and media ID to its active root and generation. Return JSON errors with a stable code and a safe message.

| Method and route | Result |
| --- | --- |
| POST /api/roots/pick | 201 with rootId, rootFolderId, generation and displayName, or 204 on cancellation |
| POST /api/roots/{rootId}/refresh | 202 with the new generation and rootFolderId |
| GET /api/roots/{rootId}/status | Scan state, generation, discovered count and skipped entries summary |
| GET /api/folders/{folderId}/children | Immediate child folders with IDs, names and expansion state |
| GET /api/folders/{folderId}/media | A page of items, nextCursor, previousCursor, firstPosition, totalFound, order and scan state |
| GET /api/media/{id}/thumbnail | 200 WebP, 202 with Retry-After while queued, or 422 on decode failure |
| GET /api/folders/{folderId}/timeline | Where each month begins in date order, for the month headings and the date rail |
| GET /api/media/{id}/frame | A small picture from a given second of a video, for the seek bar |
| GET or HEAD /api/media/{id}/content | Original media or a requested byte range |

Media query parameters are recursive, order, cursor and limit. Default to 100 items and cap at 250. Permit an anchorId instead of a cursor for scroll restoration. Return 409 for a stale cursor, 404 for missing or inaccessible IDs and 400 for invalid parameters.

Example single item from the media list

```json
{
  "id": "m_87cd",
  "folderId": "f_a34b",
  "name": "001.MOV",
  "relativeFolder": "Trips",
  "kind": "video",
  "durationMs": 18400,
  "thumbnailState": "pending"
}
```

## Large collections and carousel navigation

### Keep work proportional to the viewport

Virtualise grid rows and expanded folder lists. Start with two extra rows above and below the viewport. Reserve fixed thumbnail boxes to prevent layout shifts. Retain at most five 100-item pages per active grid query, keep the logical row count and unloaded spacers, and refetch evicted pages on demand. Cancel obsolete requests and discard inactive folder caches promptly.

Add an indexed, monotonically increasing discovery sequence per generation. For completed scans, assign dense natural-order ranks in the worker, both globally by folder path then filename and locally within each folder. Store each folder's contiguous subtree rank interval and direct count. Index ranks by root and generation, adding folder ID for direct queries. Publish the ranks atomically. Use rank ranges for page jumps and neighbour lookups. Derive the one-based position from the rank relative to the selection. During discovery, use the recursive query with a sequence cursor and compute counts and anchor position in the same read transaction. Run expensive reads off the HTTP event loop.

For sorting by date, a background job after the ranks reads the date each item was taken and assigns one more dense rank across the root, newest first. It uses the app's own small readers for EXIF and the MP4 header, so no new dependency is needed. Dates found in files are cached with the thumbnails.

### Modal carousel

1. On card activation, save the opener ID, scroll offset, root, generation, folder, recursive flag and order. Open a labelled native modal dialog immediately using the card preview. Keep its object URL alive until the dialog releases it. Place focus on Close and announce the current filename and position through a polite live region.
2. Use the grid's page data and one-based firstPosition. Fetch missing neighbours with previousCursor or nextCursor and prefetch the adjacent page within five items of an edge. Keep only current and adjacent pages for the carousel. During scanning, retain the last sequence even at a temporary end and check for appended items on progress updates. Keep discovery order available through scan completion.
3. Render one active slide. Preload only the two neighbouring thumbnails. Prioritise active media, then neighbours, then visible grid cards. Suspend speculative grid jobs while the dialog is open. Never preload adjacent full videos.
4. On rapid input, track the requested position separately from the displayed slide. Abort obsolete loads and ignore late responses using a request sequence number. Clear the previous frame before displaying the new filename. If a preview is missing, show a loading indicator and keep controls active.
5. On slide change or close, pause the video, remove its source and call load() to release resources. Reset image transforms and release unused object URLs. Preserve native keyboard behaviour for media controls and fullscreen. On close, restore the grid order, locate the opener by anchorId, scroll its row into the virtual viewport and restore focus after mount.

## Thumbnails and playback

- Request thumbnails for visible cards first. Fetch pending thumbnails through a query function that recognises 202 and retries with backoff. Revoke temporary object URLs when cards unmount. Never load originals into the grid.
- Start with two image jobs and one video job concurrently. Deduplicate work by canonical file identity, size, modification time and thumbnail settings. Cache successful results by a hash of that key. Use atomic writes and evict least recently used entries above a proposed 1 GB budget.
- Fit images within 360 × 360 pixels without enlargement. For video, sample near 10% of duration, capped at five seconds. Retry at the first frame if needed. Bound decode time and memory. Limit FFmpeg inputs to local self-contained media and disable network access.
- Use an image element for full-size images and a video element with metadata preload and controls of our own for clips. The browser's controls cannot show a picture above the seek bar. A successful thumbnail does not establish browser playback support. Decide from the container and codecs that FFprobe reports and the browser's answer for each codec, and handle playback errors in the viewer.
- Convert other videos on the fly with FFmpeg to H.264 and AAC, delivered as HLS, which Edge and Chrome play without a library. Convert one video at a time, only slightly ahead of the player, in memory. Stop when the viewer moves on. See [spec 12.3](./spec.md) and [formats.md](./formats.md).
- Stream from an open file handle. Advertise byte ranges and set the verified MIME type and Content-Length. Return 200 for full content, 206 with Content-Range for a valid single range, or 416 with `Content-Range: bytes */<size>` for an unsatisfiable range. Ignore multi-range requests and return the full response. HEAD returns headers only. Close handles on disconnect.

## Local access and privacy

Bind to 127.0.0.1. Validate the Host header, require same-origin POSTs with a CSRF token and use an HttpOnly, SameSite=Strict session cookie. Disable cross-origin access and framing. Keep originals and thumbnails outside the public web directory. Use private, no-store responses and avoid logging absolute paths.

Resolve IDs through the catalogue. Recheck canonical containment at read time using path components, including Windows drive boundaries. Reject links and paths that changed after indexing. Verify opened file identity before streaming or decoding. Never accept a client-supplied filesystem path. Validate file signatures before serving content and set nosniff. Purge session catalogue data on shutdown or next launch after a crash. Cached thumbnails may persist locally until eviction. Provide a clear-cache action.

## Implementation and verification

1. Build the folder picker, scanner and tree. Test cancellation, empty folders, duplicate filenames, mixed-case extensions and inaccessible directories.
2. Add recursive queries, the virtual grid and thumbnail workers. Use the four-file example in the product document as an integration fixture. Verify no missing or duplicate IDs across pages.
3. Implement the viewer and streaming. Test full, open-ended, suffix and unsatisfiable ranges. Check seeking, focus restoration and unsupported codecs in the target browser.
4. Test root switching, refresh, disconnected drives, stale IDs and junctions pointing outside the root. Stub the picker in browser tests and run a real Windows picker smoke test separately.
5. Test carousel boundaries 1, 100, 101 and the final item, including mixed formats, single items, failed decodes and a scan finishing mid-navigation. Send 20 rapid Next commands from item 95 and verify item 115, no stale frames and no background audio.

### Performance acceptance tests

Use a production build on a Windows PC with at least four CPU cores, 16 GB RAM, a local SSD and a 60 Hz display. Record hardware, browser version, viewport and cache state. Test 10,001 and 30,000 files, each in a flat folder and a nested archive. Use roughly 80% 12 MP JPEGs and 20% 1080p H.264 MP4 clips. Include a separate stress run with 4K clips, MOV files and a slower external drive.

| Metric | Proposed p95 limit |
| --- | --- |
| Picker confirmation to first thumbnail with empty app cache | 2 seconds |
| Indexed folder selection to first cached row painted | 200 ms |
| Carousel open and slide change to correct cached preview with controls, measured separately | 100 ms |
| Frame interval during continuous scrolling | 20 ms |

Run at least 20 cold starts and 100 samples per interactive action per layout and size. Clear the catalogue and thumbnail cache for cold starts. Warm the tested rows and adjacent previews before cached runs. Repeat scrolling and carousel navigation during active indexing. Use browser performance marks and traces to verify paint timings. Count timeouts as failures. A placeholder alone does not qualify as a preview.

Report p50 and p95 for each scenario, including uncached slide changes, page crossings, full image decode and first playing video frame. Record scan duration, peak memory, dropped frames and outstanding jobs. After 1,000 slide changes, verify bounded page counts, a single active player and no accumulating detached media elements. These targets require validation against a running application.

## Implementation references

- [Next.js Route Handlers](https://nextjs.org/docs/app/getting-started/route-handlers)
- [Windows Forms FolderBrowserDialog](https://learn.microsoft.com/en-us/dotnet/api/system.windows.forms.folderbrowserdialog)
- [MDN guide to HTTP range requests](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Range_requests)
