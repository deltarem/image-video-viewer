# Status

Last updated: 2026-12-12

## Current phase: 0, setup, spikes and fixtures

Phase 0 is mostly done. One blocker remains: **FFmpeg is not installed**, which holds up the video parts of the fixtures and spikes S3 (browser seeking) and S4. Spike details are in [spikes.md](./spikes.md).

| Task | Status | Notes |
| --- | --- | --- |
| T0.1 Repository | Done | Git repo, `.gitignore`, `.editorconfig`, `.gitattributes`, README, first commit |
| T0.2 Next.js scaffold | Done | Next.js 16.5.1, React 19.3, TypeScript 6.0 strict, CSS Modules, brand tokens and icon. Verified in both themes in Edge and Chrome. |
| T0.3 Dependencies | Done | Exact versions pinned. Native modules load without install scripts, so they are denied in `allowScripts` (see Decisions). |
| T0.4 Build scripts | Done | `build` produces the Next.js app plus `dist/worker.js` and `dist/read-pool.js`. Lint, typecheck, format, unit and browser test scripts all pass. |
| T0.5 CI | Written, not run | `.github/workflows/ci.yml`. The repo has no remote yet, so it has never run. |
| T0.6 Basic fixture | Code done, not verified | Needs `tests/fixtures/assets/sample-h264.mov`, made once with FFmpeg. Its test is skipped until then. |
| T0.7 Edge-case fixture | Done except videos | 274 entries: empty folders, duplicates, mixed-case and alias extensions, natural-order names, non-ASCII names, a path over 260 characters, a locked folder (deny ACL), a junction out of the root, a file symlink, broken and mismatched files, 250-image boundary folder, animated GIF/WebP. Videos (long clip, HEVC, VP9) are added automatically once FFmpeg is present. Removal clears the ACL and unlinks links first (tested). |
| T0.8 Large archive generator | Code done, not run | Needs FFmpeg for the clips. A 30,000-file set is about 50 GB. |
| S1 Folder picker | Pass, one manual check | Dialog in 1.2 to 1.6 s after the cmdlet-free rewrite (was 6 to 8 s with pwsh). Non-ASCII paths, cancel and OK all correct. Manual check left: focus when triggered from the browser. |
| S2 Native modules in Next.js | Pass | SQLite, read-pool threads, koffi and Sharp all work in the production build after two Turbopack workarounds. |
| S3 Range streaming | Partial | HTTP behaviour and handle cleanup pass. Next.js strips `Content-Length` (open item in spec 12.2). Browser seeking test blocked by FFmpeg. |
| S4 Playback support | Blocked | Needs FFmpeg to make test clips |
| S5 Scan throughput | Pass on SSD | First batch in 16 to 47 ms, 30,000 files in 2.5 s with the async attribute check. USB drive and real archive not tested. |
| S6 Online-only detection | Pass, one manual check | 224 placeholders detected; `stat` does not download them. Manual check left: pinning clears the flag. |

Test results at the time of writing: unit tests 27 passed, 1 skipped (needs the sample video); browser smoke tests 8 of 8 passed in Edge and Chrome; lint, typecheck and format clean.

## Blocked: FFmpeg

The `ffmpeg-static` package downloads its binary in an install script, and approving that script was refused by the session's permission rules. Either of these unblocks it:

- Install FFmpeg system-wide: `winget install Gyan.FFmpeg` (puts `ffmpeg.exe` and `ffprobe.exe` on `PATH`), or
- Approve the package script yourself: `npm install-scripts approve ffmpeg-static` then `npm rebuild ffmpeg-static`.

Then run, in order:

1. `npx tsx tests/fixtures/make-assets.ts` (and commit the two small sample videos)
2. `npm test` (the basic fixture test stops skipping)
3. `npm run fixtures:large -- --count 30000 --layout nested`
4. Spike S3 browser seeking and S4 playback (harnesses still to be written)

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
- **Install scripts denied for `better-sqlite3`, `koffi` and `esbuild`.** Their prebuilt binaries load without them (checked).
- **`compress: false`** in `next.config.ts`. Compression has no value over loopback.
- **Fixtures live outside the repo** in `..\lmv-fixtures`. The edge fixture's locked folder broke Prettier when it lived inside the repo.
- **Spike code kept in the repo** (`spikes/`, `src/app/api/spike/`, `src/app/spike/`) rather than on a throwaway branch, because phase 1 builds on it. Spike routes return 404 unless `MEDIA_VIEWER_SPIKES=1`. Remove them in phase 1.
- **Pulled forward from later phases:** `src/server/http/range.ts` with its tests (U2, phase 3), a minimal read pool (T1.3) and `src/shared/fileAttributes.ts` (T1.10), because the spikes needed them.

## Next

1. Unblock FFmpeg and finish T0.6, T0.8, S3 and S4.
2. Decide on spec 12.2 (`Content-Length`) from the S3 browser result.
3. Push to a remote so CI runs.
4. Start phase 1 (plan section 5).
