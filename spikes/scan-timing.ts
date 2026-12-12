// Times the production scanner (src/worker/scanner.ts) on a folder, outside the app.
// Usage: npx tsx spikes/scan-timing.ts <folder> [runs]
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { commitNewRoot } from "../src/server/catalogue/roots";
import { openCatalogue } from "../src/server/db/open";
import { displayNameFor } from "../src/server/roots/validate";
import { createSession } from "../src/server/session";
import { isOnlineOnlyAsync } from "../src/shared/fileAttributes";
import { runScan } from "../src/worker/scanner";

async function main() {
  const folder = path.resolve(process.argv[2] ?? ".");
  const runs = Number(process.argv[3] ?? 3);
  for (let i = 0; i < runs; i++) {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "lmv-timing-"));
    const db = openCatalogue(path.join(dataDir, "catalogue.db"));
    const session = createSession(db);
    const root = commitNewRoot(db, session, folder, displayNameFor(folder));
    let firstBatchMs: number | null = null;
    const t0 = performance.now();
    const poll = setInterval(() => {
      if (firstBatchMs !== null) return;
      const n = (
        db.prepare("SELECT discoveredCount AS n FROM roots WHERE id = ?").get(root.rootId) as {
          n: number;
        }
      ).n;
      if (n > 0) firstBatchMs = Math.round(performance.now() - t0);
    }, 5);
    const outcome = await runScan(
      { db, isOnlineOnly: isOnlineOnlyAsync, appDataDir: dataDir },
      root.rootId,
      1,
    );
    const totalMs = Math.round(performance.now() - t0);
    clearInterval(poll);
    const n = (
      db.prepare("SELECT discoveredCount AS n FROM roots WHERE id = ?").get(root.rootId) as {
        n: number;
      }
    ).n;
    console.log(JSON.stringify({ run: i + 1, outcome, files: n, firstBatchMs, totalMs }));
    db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
