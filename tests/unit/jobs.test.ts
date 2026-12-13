// Worker queue, crash recovery (plan T1.11) and purge.
import { describe, expect, it } from "vitest";
import { commitNewRoot } from "@/server/catalogue/roots";
import { claimJob, finishJob, recoverInterrupted } from "@/worker/jobs";
import { runPurge } from "@/worker/purge";
import { runRanks } from "@/worker/ranks";
import { runScan } from "@/worker/scanner";
import { makeBasicFixture } from "../fixtures/make-basic";
import { noOnlineOnly, sessionWithRoot, tempCatalogue } from "../support/catalogue";

describe("job queue", () => {
  it("claims by priority, then age, and never twice", async () => {
    const cat = await tempCatalogue();
    try {
      const insert = cat.db.prepare(
        "INSERT INTO jobs (rootId, generation, type, priority, state, updatedAtMs) VALUES ('r', 1, ?, ?, 'queued', 0)",
      );
      insert.run("purge", 9);
      insert.run("scan", 0);
      insert.run("scan", 0);
      const a = claimJob(cat.db)!;
      const b = claimJob(cat.db)!;
      const c = claimJob(cat.db)!;
      expect([a.type, b.type, c.type]).toEqual(["scan", "scan", "purge"]);
      expect(a.id).toBeLessThan(b.id);
      expect(claimJob(cat.db)).toBeNull();
      finishJob(cat.db, a.id, "done");
      const state = cat.db.prepare("SELECT state FROM jobs WHERE id = ?").get(a.id) as {
        state: string;
      };
      expect(state.state).toBe("done");
    } finally {
      await cat.cleanup();
    }
  });
});

describe("recoverInterrupted (T1.11)", () => {
  it("restarts an interrupted scan as a new generation that then completes", async () => {
    const cat = await tempCatalogue();
    const fixture = await makeBasicFixture();
    try {
      const { rootId } = sessionWithRoot(cat.db, fixture.root);
      // Simulate a crash mid-scan: the job was running when the worker died.
      const job = claimJob(cat.db)!;
      expect(job.type).toBe("scan");

      const { restarted } = recoverInterrupted(cat.db);
      expect(restarted).toEqual([rootId]);
      const root = cat.db
        .prepare("SELECT activeGeneration, status FROM roots WHERE id = ?")
        .get(rootId);
      expect(root).toEqual({ activeGeneration: 2, status: "scanning" });
      expect(
        (cat.db.prepare("SELECT state FROM jobs WHERE id = ?").get(job.id) as { state: string })
          .state,
      ).toBe("cancelled");

      const next = claimJob(cat.db)!;
      expect(next.generation).toBe(2);
      expect(
        await runScan(
          { db: cat.db, isOnlineOnly: noOnlineOnly, appDataDir: cat.dataDir },
          rootId,
          2,
        ),
      ).toBe("walked");
      expect(await runRanks(cat.db, rootId, 2)).toBe("complete");
      const media = cat.db
        .prepare("SELECT count(*) AS n FROM media WHERE rootId = ? AND generation = 2")
        .get(rootId);
      expect(media).toEqual({ n: 4 });

      // A second recovery leaves a queued scan alone.
      cat.db.prepare("UPDATE roots SET status = 'scanning' WHERE id = ?").run(rootId);
      cat.db
        .prepare(
          "INSERT INTO jobs (rootId, generation, type, priority, state, updatedAtMs) VALUES (?, 2, 'scan', 0, 'queued', 0)",
        )
        .run(rootId);
      expect(recoverInterrupted(cat.db).restarted).toEqual([]);
    } finally {
      await fixture.remove();
      await cat.cleanup();
    }
  });
});

describe("runPurge", () => {
  it("removes old generations of the active root and everything of a retired root", async () => {
    const cat = await tempCatalogue();
    const fixture = await makeBasicFixture();
    try {
      const { session, rootId } = sessionWithRoot(cat.db, fixture.root);
      await runScan({ db: cat.db, isOnlineOnly: noOnlineOnly, appDataDir: cat.dataDir }, rootId, 1);

      // New generation for the same root: generation 1 rows become old.
      cat.db.prepare("UPDATE roots SET activeGeneration = 2 WHERE id = ?").run(rootId);
      await runPurge(cat.db, rootId);
      const left = cat.db.prepare("SELECT count(*) AS n FROM media WHERE rootId = ?").get(rootId);
      expect(left).toEqual({ n: 0 });
      expect(cat.db.prepare("SELECT 1 AS x FROM roots WHERE id = ?").get(rootId)).toEqual({ x: 1 });

      // Switch the session to another root: the first root is retired and fully removed.
      commitNewRoot(cat.db, session, fixture.root, "again");
      await runPurge(cat.db, rootId);
      expect(cat.db.prepare("SELECT 1 FROM roots WHERE id = ?").get(rootId)).toBeUndefined();
      expect(
        cat.db.prepare("SELECT count(*) AS n FROM folders WHERE rootId = ?").get(rootId),
      ).toEqual({ n: 0 });
    } finally {
      await fixture.remove();
      await cat.cleanup();
    }
  });
});
