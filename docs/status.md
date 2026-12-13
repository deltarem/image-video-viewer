# Status

Last updated: 2026-12-13

## Current phase: 2, queries, ranks, thumbnails and grid

Phase 2 is done. You can choose a folder and browse everything in it as a grid of previews, while the scan is still running. Opening a photo or video is phase 3, so clicking a card only focuses it.

| Task | Status | Notes |
| --- | --- | --- |
| T2.1 to T2.5 Media queries, ranks, cursors, media route | Done | U5, U7 and U8 pass. The four rows of spec 9.4 are tested through the API. Ranking 30,000 items takes 0.6 to 0.9 s. |
| T2.6 Thumbnail cache | Done | Hits, eviction order, a crash during a write and a damaged index are tested. |
| T2.7 File signatures and path safety | Done | U3 and U4 pass. |
| T2.8, T2.9 Image and video thumbnails | Done | Every file in the edge fixture ends in `ready` or `failed`. Without FFmpeg (cards part of M4), photos work and videos show a generic card. |
| T2.10, T2.11 Scheduling and thumbnail route | Done | A visible card overtakes 1,000 queued background jobs. Each response code is tested. |
| T2.12 to T2.14 Grid data, grid, cards | Done | C3 passes. Late answers from another folder never appear. At most 99 cards in the DOM at 1920 x 1080. |
| T2.15 Include subfolders, empty states | Done | C2 and E1 pass. |
| T2.16 Live scan and reorder | Done | E2 passes on 12,000 files: the card you were looking at stays within 1 px. |
| T2.17 Root change mid-scan | Done | E3 passes: a recorder on the page saw nothing of the old root. |
| T2.18 P1 and P2 measured | Done | See below and [perf-results.md](./perf-results.md). |

**Phase 2 exit:** U3 to U8, C2, C3, E1, E2, E3 and E17 (grid part) pass. P1 is met: p95 625 ms against 2 s, over 20 cold starts with 30,000 files. The embedded-preview step (spec 17, item 6) is not needed.

**P2 is missed:** p95 233 ms against 200 ms. It is not a phase 2 exit condition; plan T5.5 covers it, and perf-results.md lists where the time goes.

**Test results:** unit 208 passed, 3 skipped (real dialog, opt-in; run by hand and passed); browser 48 passed in Edge and Chrome, 2 skipped (large archive, opt-in); lint, typecheck, format and build clean.

### Fixed after phase 2: the root folder could not be chosen (2026-12-13)

The page said "A folder picker is already open", but no dialog was in sight. Three causes:

| Cause | Fix |
| --- | --- |
| The dialog opened behind the browser. The script asked for "always on top" before showing its window, which has no effect. | Asked for after the window is shown. The real dialog now opens in front with keyboard focus. |
| After a reload, the hidden dialog still blocked every new pick, for up to 10 minutes. | Closing or reloading the page closes its dialog. A lock left by a stopped server is ignored. The message says where to look. |
| `npm run dev` had no worker, so a chosen folder would not have been scanned. | `npm run dev` now starts the worker too. |

This was open as a manual check in phase 1 ("Picker in front of the browser"). The opt-in test with the real dialog now checks it.

### Phase 2 notes

- **Spec error found:** sorting by `pathKey` mixes the files of folders such as `img1` and `img01`. Ranks now come from a walk of the folder tree (spec 6.4).
- **Spec number corrected:** "about 60 cards in the DOM" does not fit the spec's own column width and overscan at 1080p. It now says about 100 (spec 14.2).
- **Scan speed:** every file now also gets a thumbnail job, which made the scan slower. A larger SQLite checkpoint interval won back about 20%. A 30,000-file scan still takes longer than in phase 1 (about 7 to 8 s for the scanner alone, 4 to 5 s before; timings varied a lot between runs).
- **Old catalogues:** a catalogue from another schema version is emptied when opened.
- **Tests with a time limit** run after the other unit tests, because 20 files sharing the CPU made the ranking test fail.
- **Standby:** browser tests and measurements ask Windows to stay awake while they run. Standby caused two false failures.
- **Still to come, by plan:** Refresh (T4.1), several-tabs banner (T4.3), More menu with Clear thumbnail cache (T4.6).

Phase 1 (root, scan and tree) is complete; its details are in git history at `537a6bb`.

## Manual checks for you

| Check | How |
| --- | --- |
| Your own photos | `npm run build`, `npm start`, choose a real archive. Do previews, rotation and video lengths look right? |
| Picker in front of the browser | Checked by a test now, and seen in front of Chrome on a two-monitor PC. Worth one look in Edge: press **Choose root folder**. Does the dialog appear in front and accept typing straight away? |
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
- CI (`.github/workflows/ci.yml`) runs on every push. Its results on GitHub have not been checked yet.

## Next

1. Push `phase-2-grid` and check the CI result on GitHub.
2. Start phase 3 (plan section 7): carousel and streaming.
