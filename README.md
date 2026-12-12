# Local Media Viewer

Browse a local photo and video archive on Windows without importing or changing files. Status: phase 0 (setup) of [docs/plan.md](docs/plan.md); see [docs/status.md](docs/status.md).

## Requirements

- Windows 11, Node.js 26 (see `.nvmrc`)
- Microsoft Edge or Google Chrome
- FFmpeg and FFprobe on `PATH` or in `FFMPEG_PATH` / `FFPROBE_PATH` (optional for the app, needed for video fixtures)

## Commands

| Command | Purpose |
| --- | --- |
| `npm install` | Install dependencies |
| `npm run dev` | Dev server on http://127.0.0.1:3210 |
| `npm run build` / `npm start` | Production build and server |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | Browser tests in Edge and Chrome (Playwright) |
| `npm run lint` / `npm run typecheck` / `npm run format` | Code checks |

## Test fixtures

Generated archives go to `..\lmv-fixtures` (override with `LMV_FIXTURES_DIR`), outside the repo.

- `npx tsx tests/fixtures/make-assets.ts` creates the small committed sample videos (needs FFmpeg).
- `npm run fixtures:basic` builds the four-file example from the spec.
- `npm run fixtures:edge` builds edge cases, including a folder you cannot open. Remove it with `npm run fixtures:edge -- --remove`, not by deleting it by hand.
- `npm run fixtures:large -- --count 30000 --layout nested` builds a large archive (about 55 GB for 30,000 files).

## Docs

[Intent](docs/Intend.md) · [Technical design](docs/tech.md) · [Spec](docs/spec.md) · [Brand](docs/brand.md) · [Plan](docs/plan.md) · [Spike results](docs/spikes.md)
