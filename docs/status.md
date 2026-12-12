# Status

Last updated: 2026-12-12

## Current phase: 1, root, scan and tree

Phase 1 is done. You can start the app, choose a folder, watch it scan, and browse its folder tree. The grid of photos and videos is phase 2, so the right-hand panel shows a placeholder.

| Task | Status | Notes |
| --- | --- | --- |
| T1.1 App data and launcher | Done | `scripts/launcher.mjs` (`npm start` or `scripts\start.ps1`). Test: a stale catalogue is gone after start; "stop" leaves no child processes, no catalogue files and a closed port. |
| T1.2 Catalogue schema | Done | `src/server/db/schema.ts`, WAL, `busy_timeout`. Shared by server, worker and read pool. |
| T1.3 Read pool | Done | Abort support and crash replacement added. A 1 s query on one thread does not delay the other. Not used by phase 1 routes yet (their queries are single indexed lookups); the media queries in phase 2 use it. |
| T1.4 Request guard and session | Done | Host check, session cookie (HttpOnly, SameSite=Strict), Origin and CSRF token on POST, security headers. Tested: wrong Host, no session, missing or wrong token, wrong or missing Origin. |
| T1.5 Shared schemas and errors | Done | `src/shared/api.ts`, `schemas.ts`, `errors.ts` (codes, statuses and brand wording in one place). |
| T1.6 FolderPicker | Done | Windows and stub pickers pass the same contract test, including a non-ASCII folder name; the real dialog was driven automatically (`LMV_REAL_PICKER=1`). |
| T1.7 Root validation | Done | U3 (14 containment cases) and U10 (10 location cases) pass. |
| T1.8 `POST /api/roots/pick` | Done | Tested: 204 cancel, 201 switch, 6 kinds of 422 (missing, file, network drive, UNC, locked folder, app data folder), Retry at the failed folder, 409 busy, 500 picker failure, 400 bad body, old root retired. |
| T1.9 Natural sort keys | Done | U1 passes. |
| T1.10 Online-only check | Done | Scanner uses the async variant (spike S5). U9 scanner part passes with a mocked attribute check. |
| T1.11 Worker job loop | Done | Real-process test: a worker killed mid-scan, then restarted, finishes the scan as generation 2 (10,000 files) and purges generation 1. |
| T1.12 Scanner | Done | U6 passes on the full edge fixture: every media file found, links and the locked folder skipped with the right reasons, empty folders kept, app data folder ignored, cancel on root switch, `root_unavailable` on a missing root. |
| T1.13 Status and folder routes | Done | Tested: status while scanning and complete, `root_changed` for an old root, natural-order children, ancestors, 404 across roots and sessions, 400 for malformed ids. |
| T1.14 App shell | Done | Toolbar, resizable tree panel (drag or arrow keys, 200 to 480 px), grid placeholder. Matches brand 8.2 in screenshots. |
| T1.15 Welcome and RootPicker | Done | Browser tests with the stub: cancel, waiting state, locked folder with Retry, network folder without Retry. |
| T1.16 ScanStatus | Done | Live count while scanning, final count, online-only and skipped counts, Details popover, failure text, completion dot. |
| T1.17 FolderTree | Done | C1 component tests; keyboard browser test; a root with 5,000 folders keeps fewer than 80 rows in the DOM and End reaches the last folder in under a second. |
| T1.18 Breadcrumbs | Done | Selecting a segment selects that folder and reveals it in the tree. Long paths collapse into a "…" menu. |

**Phase 1 exit:** U1, U3, U6, U9 (scanner part), U10, C1 pass, and the real picker passed its contract test (the automated part of M1). Picking the 30,000-file archive in the browser: first count shown after 0.5 s, the year folders appear while the count rises, "30,000 items" after 8.0 s. The scanner alone takes 4.0 to 4.7 s for that archive; the rest is picker, polling intervals and a browser sharing the CPU. No phase 1 target covers this; the first-thumbnail target (P1) is measured in phase 2.

**Test results:** unit 101 passed, 2 skipped (real dialog, opt-in); browser 28 passed in Edge and Chrome, 2 skipped (large archive, opt-in, run once by hand); lint, typecheck, format and build clean.

### Phase 1 notes

- **Not in phase 1 yet (by plan):** Refresh (T4.1) and the More menu with Clear thumbnail cache (T4.6) are not in the toolbar. The several-tabs banner is T4.3. The grid is phase 2.
- **Scan completion:** the scanner marks a scan complete when the walk ends. Phase 2 (T2.2) moves that into the rank job, which publishes ranks before marking it complete (spec 6.4).
- **Spike routes removed** as planned, with the harnesses that needed them. They remain in git history at `7edad0c`. Standalone harnesses stay in `spikes/`, plus `spikes/scan-timing.ts` for timing the production scanner.
- **Bug found and fixed while testing:** the tree polls only while scanning. A small folder can finish between two polls, leaving an empty child list on screen. The dashboard now refetches the tree once when a scan ends.

### Decisions made in phase 1 (recorded in the spec)

- **Launcher in Node** (`scripts/launcher.mjs`) with `start.ps1` as a cmdlet-free wrapper (spec 3).
- **Integer ids for `jobs` and `skipped`**, schema as a TypeScript string, `sessions.pickerOpen` dropped because the lock lives in `service_state` (spec 4.2).
- **Session response includes `rootFolderId`** so a reloaded page can show the tree at once (spec 8.2).
- **Skipped folders stay selectable** and are announced as "(couldn't be opened)" to screen readers, rather than marked disabled, because selecting one shows the reason (spec 9.3).
- **Fixture code avoids `import.meta`**: Playwright loads TypeScript as CommonJS. Paths resolve from the repository root.

## Manual checks for you

| Check | How |
| --- | --- |
| Picker in front of the browser | `npm run build`, `npm start`, press **Choose root folder** in Edge and in Chrome. Does the dialog appear in front and accept typing straight away? |
| Network drive | If you have a mapped network drive, choose a folder on it: the app should say network folders aren't supported yet. |
| OneDrive pinning | Right-click an online-only file in OneDrive, choose "Always keep on this device", then run `npx tsx spikes/s6-onedrive.ts`. |
| USB drive scan speed | With a USB drive attached: `npx tsx spikes/scan-timing.ts <folder on the drive>`. |

## Phase 0 summary

Done: project setup, all six spikes and all fixture generators. Details in [spikes.md](./spikes.md). Key decisions:

- TypeScript 6.0 (not 7.0) and ESLint 9 for `eslint-config-next` 16.5 compatibility.
- Install scripts denied for `better-sqlite3`, `koffi` and `esbuild` (prebuilt binaries load without them). FFmpeg comes from winget (`Gyan.FFmpeg` 9.1), not `ffmpeg-static`.
- `compress: false`; media stays in Route Handlers without `Content-Length` (spec 12.2).
- Fixtures live in `..\lmv-fixtures`, outside the repo. The 30,000-file archive is 54.9 GB.
- `AGENTS.md` is generated by Next.js 16.5 on server start and is committed.
- CI (`.github/workflows/ci.yml`) is written but has not run: the repo has no remote.

## Next

1. Push to a remote so CI runs (needs a repository from you).
2. Start phase 2 (plan section 6): media queries, ranks, thumbnails and the grid.
