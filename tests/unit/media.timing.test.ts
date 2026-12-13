// Speed of ranks and pages on 30,000 items (spec 6.4, plan T2.2). Runs after the other unit tests
// (see vitest.config.mts): with 20 test files sharing the CPU, the numbers would say nothing.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mediaPage } from "@/server/catalogue/media";
import { runRanks } from "@/worker/ranks";
import { tempCatalogue, type TempCatalogue } from "../support/catalogue";
import { syntheticRoot } from "../support/synthetic";

let cat: TempCatalogue;
beforeEach(async () => {
  cat = await tempCatalogue();
});
afterEach(async () => {
  await cat.cleanup();
});

const FILES = Array.from(
  { length: 30_000 },
  (_, i) => `${2000 + (i % 20)}/Event ${i % 900}/IMG_${i}.jpg`,
);

describe("30,000 items", () => {
  it("are ranked in under 2 seconds", async () => {
    const root = syntheticRoot(cat.db, FILES);
    const started = performance.now();
    expect(await runRanks(cat.db, root.rootId, 1)).toBe("complete");
    const ms = performance.now() - started;
    console.warn(`ranked 30,000 items in ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(2000);
  });

  it("are paged quickly at any depth", async () => {
    const root = syntheticRoot(cat.db, FILES);
    await runRanks(cat.db, root.rootId, 1);
    const times: Record<string, number> = {};
    for (const order of ["discovery", "natural"] as const)
      for (const rel of ["", "2005"])
        for (const position of [1, 1401]) {
          const started = performance.now();
          const res = mediaPage(cat.db, {
            sessionId: root.session.id,
            folderId: root.folders.get(rel)!,
            recursive: true,
            order,
            limit: 100,
            position,
          });
          times[`${order} "${rel}" @${position}`] = Math.round(performance.now() - started);
          expect(res.ok && res.page.items).toHaveLength(100);
        }
    console.warn(JSON.stringify(times));
    expect(Math.max(...Object.values(times))).toBeLessThan(150);
  });
});
