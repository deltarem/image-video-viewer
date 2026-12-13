# Status

Last updated: 2026-12-13

## More video formats (branch `video-formats`)

Asked for after phase 4: MKV, MXF, AVCHD, AVI, WMV, MPEG, FLV, OGV and others next to MP4, MOV and WebM. Done; [formats.md](./formats.md) has the support matrix and the limits.

| Part | Notes |
| --- | --- |
| Finding files | One list of formats. `.ts` and `.ogg` files are looked into first, so source code and music stay out |
| Playing | The original if the browser can, otherwise converted by FFmpeg while it is watched. No new dependency |
| Messages | Copy-protected, sound only, damaged, and FFmpeg missing |
| Tests | 51 generated samples through scan, preview, details and conversion, and played one after the other in Edge and Chrome |

### Problems found and fixed on the way

| Problem | Cause and fix |
| --- | --- |
| A copy-protected MP4 showed nothing at all, not even an error | The browser loads its details and then waits. Protection is now read from the file itself |
| Sound but no error for some films in Chrome | Chrome plays AC-3 films silently. Each browser is now asked about the sound codec too |
| A 2-minute DVD file claimed to last 26 hours | The clock in the file starts again halfway. Its frames are now counted |
| A jump in some `.ts` files gave an empty picture | Keyframes can be 10 seconds apart and these files have no index. The conversion now starts 12 seconds early |
| DV and DVD previews were too narrow | Their pixels are not square, which the preview ignored |

### Not checked

Real files from cameras, DVDs, iTunes and Windows Media programs, WMV 3 and VC-1 (no FFmpeg encoder exists), HDR, and playing from a slow external drive.

## Preview pictures on the seek bar (branch `video-formats`)

Asked for: a small picture above the seek bar, as on YouTube. Done (spec 10.10, 12.4).

| Part | Notes |
| --- | --- |
| Controls | The browser's own controls cannot do this, so videos now have a bar of our own: play, seek, time, volume, full screen |
| Pictures | Made by FFmpeg when the pointer is there, from the nearest keyframe. About 0.2 s for small videos and 0.3 to 0.7 s for 4K, also in the middle of a 9 GB file |
| Formats | Checked with all 51 samples, also while a video is being converted. No new dependency |

No longer there: the playback speed and download entries of the browser's own controls.

## Sort by date (branch `video-formats`)

Asked for after the video formats: a date rail like the one in Google Photos. Done.

| Part | Notes |
| --- | --- |
| Dates | Read after the scan from EXIF or the MP4/MOV header, otherwise the modified date (spec 6.8). No new dependency |
| Grid | **Sort by date** shows the newest first. Folder order stays the default. The viewer follows |
| Rail | Years and month dots at the right edge: click, drag, wheel or keyboard (spec 9.9) |
| Speed | 30,000 files: ready 165 s after the scan on a first visit, while previews are made as well (63 s without), with a counter in the toolbar; 8 s of work on a later visit. On a busy PC a first visit to a large archive can take over 10 minutes. Pages take 4 to 8 ms, the months 82 ms. The first preview comes as fast as before ([perf-results.md](./perf-results.md)) |

Found on the way: reading dates waits while a video or photo is open, and took up one of the two places for scans meanwhile. With the app open in two browsers, a new scan could wait for minutes. Dates now have a queue of their own.

Not done: month headings inside the grid, and dates from inside MKV, AVI and the other video formats, which use the modified date.

## Test results for the three features above

Unit: 558 passed, 3 skipped (opt-in). Lint, typecheck, format and build clean. Browser, Edge and Chrome: 129 passed, 3 failed and 2 skipped (opt-in) in the last full run. The 3 pass since, in a run of their two files (30 passed); the full suite was not repeated after that.

| Failed, in Edge only | Cause |
| --- | --- |
| E17, a preview took 12 s | It waited behind previews requested by the windows of earlier tests, while a build slowed the PC down. Nothing changed |
| E8, another folder during a scan | The test removed its request handler while an answer was passing through it. Test fixed |
| Clearing the cache during a scan | The test counted the planned 409 for the root that had just been replaced. Test fixed |

## Current phase: 4, hardening

The automated part of phase 4 is done. Five checks need a person or real hardware, see below; until then the phase is not closed.

| Task | Status | Notes |
| --- | --- | --- |
| T4.1 Refresh | Done | E8 passes. **Refresh** is in the toolbar, the viewer and the lost-folder banner, and returns to the folder you were in. |
| T4.2 Lost files and root | Automated part done | E9 passes with a deleted file and with the whole folder moved away and back. Open: a real USB drive. |
| T4.3 Several tabs | Done | E16 passes, with and without messages between tabs, and with the viewer open. |
| T4.4 Headers and CSP | Done | E12 passes. A whole visit causes no policy violation. |
| T4.5 Changed paths | Done | Junctions, file links, hard links and a replaced root are refused for originals and previews. |
| T4.6 Clear thumbnail cache | Done | In the **...** menu, with its size. Clearing during a scan causes no errors. |
| T4.7 Logging | Done | The browser tests fail if a full path reaches the log. |
| T4.8 Archive and offline checks | Scripts done | M2, M3 and M4 pass on the edge fixture (488 items). Open: network disconnected, and M6 on a real OneDrive folder. |
| T4.9 Accessibility | Automated part done | axe (light and dark), keyboard only, 200% zoom and emulated high contrast pass. Open: Narrator and real High Contrast. |

**Test results of phase 4:** unit 262 passed, 3 skipped (real folder dialog, opt-in); browser 114 passed in Edge and Chrome, 2 skipped (large archive, opt-in); lint, typecheck, format and build clean. The browser tests need a quiet PC: 12 failed in a run next to other heavy work, and none in the run after it.

### Problems found and fixed on the way

| Problem | Cause and fix |
| --- | --- |
| Opening a photo took 11 s after clearing 20,000 thumbnails | All files were deleted at once, which held up every other file access. They are now deleted one by one; the same test takes 0.15 s |
| A preview saved while its folder was being cleared could be marked failed | Windows refuses access for a moment. The write is now tried again (15 to 24 errors per 20 s stress run before, none after) |
| A drive lost in the last folder of a scan ended as a complete scan | The root is now checked whenever a file cannot be read |
| Another program on this PC could show previews in its own page | `SameSite=Strict` ignores the port. Responses now send `Cross-Origin-Resource-Policy` |
| The strict CSP blocked the icons' styles | Switched to the icon variant with a plain stylesheet |
| High contrast: the switch looked empty, the panel divider showed no focus | System colours and a focus ring added |

### Phase 4 notes

- One axe rule (`label-content-name-mismatch`) is replaced for cards. It wants the folder and video length word for word in the spoken name; the test checks that the spoken name starts with the file name instead, for example "001.MOV, video, in Trips".
- An idle tab polls the status endpoint every 5 seconds instead of the session endpoint (spec 9.8).

Earlier phases are in git history: phase 3 at `aa9c1cf`, phase 2 at `2f3cd0a`. Target P2 is still missed (p95 233 ms against 200 ms) and is planned for T5.5.

## Manual checks for you

Needed to close phase 4:

| Check | How |
| --- | --- |
| USB drive (E9) | Choose a folder on a USB drive, browse, then pull the drive. A banner with **Refresh** and **Change root** should appear. Plug it in again: the banner goes and files open. |
| Offline (M3) | Disconnect the network and use the app for a while. Everything should work. |
| OneDrive (M6) | `npm run check:archive -- save <OneDrive folder> <file.json>`, browse it with the network disconnected, then the same with `compare`. No file may have been downloaded. |
| Narrator | Win+Ctrl+Enter. Choose a folder, walk the tree and the grid, open a photo, go to the next one, close. Is everything announced sensibly? |
| High Contrast | Left Alt+Left Shift+Print Screen. Are the selected folder, the switch and the focus easy to see? |

Worth doing:

| Check | How |
| --- | --- |
| Your own archive unchanged (M2) | `npm run check:session -- <folder>`. Reads every file twice, so a large archive takes long. |
| Escape in fullscreen | Open a video, press its fullscreen button, then Escape. Only fullscreen should end; a second Escape closes the viewer. |
| Two MP4 files without a preview | Open the 963-item archive again while the app runs, so the cause can be looked up. FFprobe reads both, so a preview should be possible. |
| Your own videos | Open a few old camera, DVD and `.wmv` files, jump around in them, and listen. The tests only used generated files. |
| Picker in front of the browser | Checked by a test, and seen in front of Chrome. Worth one look in Edge. |
| Network drive | Choose a folder on a mapped network drive: the app should say network folders aren't supported yet. |
| OneDrive pinning | Choose "Always keep on this device" for an online-only file, then run `npx tsx spikes/s6-onedrive.ts`. |
| USB drive scan speed | `npx tsx spikes/scan-timing.ts <folder on the drive>` |

## Phase 0 summary

Done: project setup, all six spikes and all fixture generators. Details in [spikes.md](./spikes.md). Key decisions:

- TypeScript 6.0 (not 7.0) and ESLint 9 for `eslint-config-next` 16.5 compatibility.
- Install scripts denied for `better-sqlite3`, `koffi` and `esbuild` (prebuilt binaries load without them). FFmpeg comes from winget (`Gyan.FFmpeg` 9.1), not `ffmpeg-static`.
- `compress: false`; media stays in Route Handlers without `Content-Length` (spec 12.2).
- Fixtures live in `..\lmv-fixtures`, outside the repo. The 30,000-file archive is 54.9 GB.
- `AGENTS.md` is generated by Next.js 16.5 on server start and is committed.
- CI (`.github/workflows/ci.yml`) runs on every push. Its results on GitHub have not been checked yet.

## Next

1. Do the five manual checks that close phase 4.
2. Check the CI result on GitHub; it has not been looked at yet.
3. Start phase 5 (plan section 9): performance.
