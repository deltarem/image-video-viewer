// worker_threads entry, bundled to dist/read-pool.js.
// Holds read-only better-sqlite3 connections so slow queries never block the HTTP event loop.
import Database from "better-sqlite3";
import { parentPort, threadId } from "node:worker_threads";
import { mediaPage, timeline } from "../catalogue/media";
import type { ReadRequest, ReadResponse } from "./protocol";

const connections = new Map<string, Database.Database>();

function connection(dbPath: string): Database.Database {
  let db = connections.get(dbPath);
  if (!db) {
    db = new Database(dbPath, { readonly: true, fileMustExist: true });
    db.pragma("busy_timeout = 2000");
    connections.set(dbPath, db);
  }
  return db;
}

function busyWait(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // deliberate CPU wait for tests
  }
}

parentPort?.on("message", (req: ReadRequest) => {
  let res: ReadResponse;
  const { id } = req;
  try {
    if (req.delayMs) busyWait(req.delayMs);
    const db = connection(req.dbPath);
    if (req.kind === "media") {
      res = { id, ok: true, media: mediaPage(db, req.args), threadId };
    } else if (req.kind === "timeline") {
      res = { id, ok: true, timeline: timeline(db, req.args), threadId };
    } else {
      const rows = db.prepare(req.sql).all(...(req.params as never[]));
      res = { id, ok: true, rows, threadId };
    }
  } catch (err) {
    res = { id, ok: false, error: (err as Error).message, threadId };
  }
  parentPort?.postMessage(res);
});
