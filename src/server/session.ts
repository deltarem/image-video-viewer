// Sessions live in SQLite (spec 4.2) so every route module sees the same state.
import type { Db } from "./db/open";
import { newId, newToken } from "./ids";

export type SessionRow = {
  id: string;
  csrfToken: string;
  activeRootId: string | null;
  lastFailedPick: string | null;
  viewerLeaseUntilMs: number;
  createdAtMs: number;
};

export function findSession(db: Db, id: string | null | undefined): SessionRow | null {
  if (!id) return null;
  return (
    (db.prepare("SELECT * FROM sessions WHERE id = ?").get(id) as SessionRow | undefined) ?? null
  );
}

export function createSession(db: Db): SessionRow {
  const row: SessionRow = {
    id: newId("s"),
    csrfToken: newToken(),
    activeRootId: null,
    lastFailedPick: null,
    viewerLeaseUntilMs: 0,
    createdAtMs: Date.now(),
  };
  db.prepare(
    `INSERT INTO sessions (id, csrfToken, activeRootId, lastFailedPick, viewerLeaseUntilMs, createdAtMs)
     VALUES (@id, @csrfToken, @activeRootId, @lastFailedPick, @viewerLeaseUntilMs, @createdAtMs)`,
  ).run(row);
  return row;
}

/** The browser renews the lease every 10 s, so a crashed tab stops counting soon (spec 10.2). */
export const VIEWER_LEASE_MS = 30_000;

export function setViewerLease(db: Db, sessionId: string, open: boolean): void {
  db.prepare("UPDATE sessions SET viewerLeaseUntilMs = ? WHERE id = ?").run(
    open ? Date.now() + VIEWER_LEASE_MS : 0,
    sessionId,
  );
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}
