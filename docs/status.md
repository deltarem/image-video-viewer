# Status

Last updated: 2026-12-12

## Current phase: 0, setup, spikes and fixtures

FFmpeg is installed (winget `Gyan.FFmpeg`, version 9.1), which unblocked the video work. Spike details are in [spikes.md](./spikes.md).

| Task | Status | Notes |
| --- | --- | --- |
| T0.1 Repository | Done | Git repo, `.gitignore`, `.editorconfig`, `.gitattributes`, README, first commit |
| T0.2 Next.js scaffold | Done | Next.js 16.5.1, React 19.3, TypeScript 6.0 strict, CSS Modules, brand tokens and icon. Verified in both themes in Edge and Chrome. |
| T0.3 Dependencies | Done | Exact versions pinned. Native modules load without install scripts, so they are denied in `allowScripts` (see Decisions). |
| T0.4 Build scripts | Done | `build` produces the Next.js app plus `dist/worker.js` and `dist/read-pool.js`. Lint, typecheck, format, unit and browser test scripts all pass. |
| T0.5 CI | Written, not run | `.github/workflows/ci.yml`. The repo has no remote yet, so it has never run. |
| T0.6 Basic fixture | Done | Sample clips committed in `tests/fixtures/assets/` (38 KB each). Its test now runs and passes. |
| T0.7 Edge-case fixture | Done | 281 entries including the long clip, HEVC MOV and VP9 WebM; every capability flag on. Removal clears the ACL and unlinks links first (tested). |
| T0.8 Large archive generator | Done | 30,000-file nested set built in 25.7 min (target: under an hour): 24,000 JPEGs, 6,000 MP4s, 887 folders, 54.9 GB, in `C:\aiwork\lmv-fixtures\large-30000-nested`. The 10,001 set and flat layouts are not built yet; build them in phase 5. |
| S1 Folder picker | Pass, one manual check | Dialog in 1.2 to 1.6 s after the cmdlet-free rewrite (was 6 to 8 s with pwsh). Manual check left: focus when triggered from the browser. |
| S2 Native modules in Next.js | Pass | SQLite, read-pool threads, koffi and Sharp all work in the production build after two Turbopack workarounds. |
| S3 Range streaming | Pass | Seeking works in Edge and Chrome without `Content-Length` (40 of 40 seeks per browser). Found and fixed a file handle leak on early aborts: 505 of 505 handles now close. Spec 12.2 decided. |
| S4 Playback support | Pass | H.264, HEVC, VP9 and AV1 play in MP4, MOV and WebM on this PC. MPEG-4 Part 2 and ProRes decode audio only, with no error event. `canPlayType` is empty for MOV even though MOV plays. Spec 10.8 updated. |
| S5 Scan throughput | Pass on SSD, one manual check | Real 30,000-file archive: first batch in 20 to 27 ms, full scan in 3.6 s with the async attribute check. Manual check left: USB drive. |
| S6 Online-only detection | Pass, one manual check | 224 placeholders detected; `stat` does not download them. Manual check left: pinning clears the flag. |

Test results at the time of writing: unit tests 28 of 28 passed; browser smoke tests 8 of 8 passed in Edge and Chrome; lint, typecheck and format clean.

## Manual checks for you

| Check | How |
| --- | --- |
| S1: picker in front of the browser | `$env:MEDIA_VIEWER_SPIKES='1'; npm run build; npm start`, open http://127.0.0.1:3210/spike/s1 in Edge and in Chrome, press both buttons. Does the dialog appear in front and accept typing straight away? |
| S1: network drive | If you have a mapped network drive, pick a folder on it; the result should show `"driveType":"Network"`. |
| S6: pinning clears the flag | Right-click an online-only file in OneDrive, choose "Always keep on this device", then run `npx tsx spikes/s6-onedrive.ts`. |
| S5: USB drive | With a USB drive attached: `npx tsx spikes/s5-scan.ts --root <folder on the drive>`. |

## Decisions made during phase 0

- **TypeScript 6.0, not 7.0.** `eslint-config-next` 16.5 supports TypeScript below 6.1.
- **ESLint 9, not 10.** Safer with the plugins bundled in `eslint-config-next`.
- **Install scripts denied for `better-sqlite3`, `koffi` and `esbuild`.** Their prebuilt binaries load without them (checked). `ffmpeg-static`'s download script stays unapproved; FFmpeg comes from the system install instead.
- **FFmpeg from winget** (`Gyan.FFmpeg`, 9.1 full build). The same install serves the app at runtime (spec 1.3).
- **`compress: false`** in `next.config.ts`. Compression has no value over loopback.
- **Media stays in Route Handlers without `Content-Length`** (spec 12.2), because browser seeking works without it.
- **Fixtures live outside the repo** in `..\lmv-fixtures`. The edge fixture's locked folder broke Prettier when it lived inside the repo.
- **Spike code kept in the repo** (`spikes/`, `src/app/api/spike/`, `src/app/spike/`) rather than on a throwaway branch, because phase 1 builds on it. Spike routes return 404 unless `MEDIA_VIEWER_SPIKES=1`. Remove them in phase 1.
- **Pulled forward from later phases:** `src/server/http/range.ts` with its tests (U2, phase 3), a minimal read pool (T1.3) and `src/shared/fileAttributes.ts` (T1.10), because the spikes needed them.

Phase 0 exit (plan: CI green, all six spikes recorded, fixtures build): spikes recorded and fixtures build. CI has not run because there is no remote.

## Next

1. Push to a remote so CI runs (needs a repository from you).
2. Do the manual checks above when convenient; none of them block phase 1.
3. Start phase 1 (plan section 5).
