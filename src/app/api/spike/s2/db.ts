// Spike S2: one write connection per server process, kept on globalThis.
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { SPIKE_DATA } from "../guard";

export const S2_DB = path.join(SPIKE_DATA, "s2.db");

const g = globalThis as unknown as { __lmvS2Db?: Database.Database };

export function writeDb(): Database.Database {
  if (!g.__lmvS2Db) {
    mkdirSync(SPIKE_DATA, { recursive: true });
    const db = new Database(S2_DB);
    db.pragma("journal_mode = WAL");
    db.pragma("busy_timeout = 2000");
    db.exec(
      "CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, at INTEGER NOT NULL)",
    );
    g.__lmvS2Db = db;
  }
  return g.__lmvS2Db;
}
