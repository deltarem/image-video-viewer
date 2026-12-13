# Local Media Viewer

Browse a local photo and video archive on Windows without importing or changing files. Status: phase 4 of [docs/plan.md](docs/plan.md) (choose a folder, scan it, browse previews, open photos and videos, sort by date, refresh); see [docs/status.md](docs/status.md).

## Requirements

- Windows 11, Node.js 26 (see `.nvmrc`)
- Microsoft Edge or Google Chrome
- FFmpeg and FFprobe on `PATH` or in `FFMPEG_PATH` / `FFPROBE_PATH` (optional: without them videos have no preview, and formats the browser can't play, such as AVI or ProRes, stay closed; needed for video fixtures). `winget install Gyan.FFmpeg` installs both.

## Run

```
npm install
npm run build
npm start
```

`npm start` (or `.\scripts\start.ps1`) starts the background worker and the server on http://127.0.0.1:3210 and opens your browser. Press Ctrl+C to stop. Options: `--no-browser`, `--port <n>`.

The app keeps its session catalogue in `%LOCALAPPDATA%\LocalMediaViewer` and deletes it when it stops. Small copies of the photos and videos you browse stay in `%LOCALAPPDATA%\LocalMediaViewer\thumbs` (up to 1 GB) so folders open quickly next time; **Clear thumbnail cache** in the **...** menu removes them. Logs of the last 7 days are in `logs` there, without full paths. The app never writes to the folders you browse.

## Formats

Photos: JPEG, PNG, WebP, GIF. Videos: MP4, MOV, WebM, MKV, MXF, AVCHD/MPEG-TS, 3GP, AVI, WMV, MPEG/VOB, FLV and OGV. Videos the browser can't play are converted by FFmpeg while you watch; the original is never changed. See [docs/formats.md](docs/formats.md) for codecs, limits and what has been checked.

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Dev server and worker on http://127.0.0.1:3210. Page and server code reload on change; restart it after changing `src/worker`. |
| `npm test` | Unit tests (Vitest). The process tests need `npm run build` first. |
| `npm run test:e2e` | Browser tests in Edge and Chrome (Playwright). Needs `npm run build` first. |
| `npm run perf -- <folder>` | Measures the first preview and folder-click times on an archive. Needs `npm run build` first. |
| `npm run check:session -- <folder>` | Runs the app over an archive and checks that no file changed and nothing left this PC. Add `--without-ffmpeg` to test without video previews. Needs `npm run build` first. |
| `npm run check:archive -- save\|compare <folder> <file.json>` | Records an archive before you use the app, and lists differences after. Never opens online-only files. |
| `npm run lint` / `npm run typecheck` / `npm run format` | Code checks |

Opt-in checks: `LMV_REAL_PICKER=1 npm test` drives the real folder dialog (it opens on screen; close any folder dialog of the app first); `LMV_LARGE_ARCHIVE=<folder> npm run test:e2e` scans a large archive in the browser; `LMV_SEEKS=1000 npm run test:e2e` runs the long video seeking check.

## Test fixtures

Generated archives go to `..\lmv-fixtures` (override with `LMV_FIXTURES_DIR`), outside the repo.

- `npx tsx tests/fixtures/make-assets.ts` creates the small committed sample videos (needs FFmpeg).
- `npm run fixtures:basic` builds the four-file example from the spec.
- `npm run fixtures:edge` builds edge cases, including a folder you cannot open. Remove it with `npm run fixtures:edge -- --remove`, not by deleting it by hand.
- `npm run fixtures:formats` builds one short video per format and codec (about 380 MB).
- `npm run fixtures:large -- --count 30000 --layout nested` builds a large archive (about 55 GB for 30,000 files).

## Docs

[Intent](docs/Intend.md) · [Technical design](docs/tech.md) · [Spec](docs/spec.md) · [Video formats](docs/formats.md) · [Brand](docs/brand.md) · [Plan](docs/plan.md) · [Spike results](docs/spikes.md) · [Status](docs/status.md)
