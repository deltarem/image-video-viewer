// Opens the catalogue. Shared by the Next.js server, the worker and the read pool (spec 3).
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { cataloguePath } from "../config";
import { SCHEMA, SCHEMA_VERSION, TABLES } from "./schema";

export type Db = Database.Database;

export function openCatalogue(file = cataloguePath(), options: { readonly?: boolean } = {}): Db {
  if (!options.readonly) mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file, {
    readonly: !!options.readonly,
    fileMustExist: !!options.readonly,
  });
  db.pragma("busy_timeout = 2000");
  if (!options.readonly) {
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    // Random ids spread each scan batch over many index pages, so at the default of 1,000 pages
    // nearly every batch set off a synced checkpoint. 10,000 pages (40 MB) took about 20% off a
    // 30,000-file scan, which pays for the thumbnail job rows.
    db.pragma("wal_autocheckpoint = 10000");
    prepareSchema(db);
  }
  return db;
}

/**
 * Creates the tables. The catalogue only describes the current session, so one left by another
 * version of the app is emptied, not migrated. The launcher deletes it anyway; `next dev` does not.
 */
function prepareSchema(db: Db): void {
  const version = () => db.pragma("user_version", { simple: true }) as number;
  if (version() === SCHEMA_VERSION) return;
  db.transaction(() => {
    const found = version(); // another process may have done it meanwhile
    if (found === SCHEMA_VERSION) return;
    if (found !== 0) for (const table of TABLES) db.exec(`DROP TABLE IF EXISTS ${table}`);
    db.exec(SCHEMA);
    db.pragma(`user_version = ${SCHEMA_VERSION}`);
  }).immediate();
}

// One write connection per server process, keyed by file so tests can switch data folders.
// Kept on globalThis because Next.js may load separate module instances per route (spec 3.2).
const g = globalThis as unknown as { __lmvDb?: { file: string; db: Db } };

export function serverDb(): Db {
  const file = cataloguePath();
  if (g.__lmvDb?.file !== file) {
    g.__lmvDb?.db.close();
    g.__lmvDb = { file, db: openCatalogue(file) };
  }
  return g.__lmvDb.db;
}

/** Test helper: closes the shared connection. */
export function closeServerDb(): void {
  g.__lmvDb?.db.close();
  g.__lmvDb = undefined;
}

export function getServiceValue(db: Db, key: string): string | null {
  const row = db.prepare("SELECT value FROM service_state WHERE key = ?").get(key) as
    { value: string } | undefined;
  return row?.value ?? null;
}

export function setServiceValue(db: Db, key: string, value: string): void {
  db.prepare(
    "INSERT INTO service_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}
