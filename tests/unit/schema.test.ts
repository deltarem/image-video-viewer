// The catalogue belongs to one session: a file left by another version is rebuilt, not migrated.
import Database from "better-sqlite3";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openCatalogue } from "@/server/db/open";
import { SCHEMA_VERSION, TABLES } from "@/server/db/schema";
import { createSession, findSession } from "@/server/session";
import { tempCatalogue } from "../support/catalogue";

describe("openCatalogue", () => {
  it("empties a catalogue with another schema version, and keeps a current one", async () => {
    const cat = await tempCatalogue();
    try {
      const file = path.join(cat.dataDir, "old.db");
      const old = new Database(file);
      old.exec("CREATE TABLE jobs (id INTEGER PRIMARY KEY, state TEXT, priority INTEGER)");
      old.exec("CREATE INDEX jobs_queue ON jobs (state, priority, id)");
      old.pragma("user_version = 1");
      old.close();

      const db = openCatalogue(file);
      const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all();
      for (const table of TABLES) expect(names).toContain(table);
      const index = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'jobs_queue'").pluck();
      expect(index.get()).toContain("lane");
      expect(db.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
      const session = createSession(db);
      db.close();

      const again = openCatalogue(file);
      expect(findSession(again, session.id)).not.toBeNull();
      again.close();
    } finally {
      await cat.cleanup();
    }
  });
});
