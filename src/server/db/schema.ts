// Catalogue schema (spec 4.2). Kept as a TypeScript string so it bundles into the server,
// the worker and the read pool without copying a .sql file around.
//
// Deviation from spec 4.2: jobs and skipped rows use INTEGER ids. They are internal,
// never sent to the client, and an integer key gives the insertion order the queue needs.
// jobs.lane splits the queue so images, videos, dates and control jobs (scan, rank, purge) each have
// their own concurrency limit and claiming the next one stays an index lookup (spec 11.1).

export const SCHEMA_VERSION = 4;

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  csrfToken TEXT NOT NULL,
  activeRootId TEXT,
  lastFailedPick TEXT,
  viewerLeaseUntilMs INTEGER NOT NULL DEFAULT 0,
  createdAtMs INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS roots (
  id TEXT PRIMARY KEY,
  sessionId TEXT NOT NULL,
  canonicalPath TEXT NOT NULL,
  displayName TEXT NOT NULL,
  activeGeneration INTEGER NOT NULL,
  status TEXT NOT NULL,
  failureCode TEXT,
  discoveredCount INTEGER NOT NULL DEFAULT 0,
  skippedCount INTEGER NOT NULL DEFAULT 0,
  onlineOnlyCount INTEGER NOT NULL DEFAULT 0,
  ranksReady INTEGER NOT NULL DEFAULT 0,
  datesState TEXT NOT NULL DEFAULT 'pending',
  datedCount INTEGER NOT NULL DEFAULT 0,
  restorePath TEXT,
  restoreFolderId TEXT,
  scanStartedAtMs INTEGER,
  scanCompletedAtMs INTEGER
);

CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY,
  rootId TEXT NOT NULL,
  generation INTEGER NOT NULL,
  parentId TEXT,
  name TEXT NOT NULL,
  relativePath TEXT NOT NULL,
  nameKey TEXT NOT NULL,
  pathKey TEXT NOT NULL,
  depth INTEGER NOT NULL,
  scanState TEXT NOT NULL,
  skipReason TEXT,
  hasChildren INTEGER NOT NULL DEFAULT 0,
  directCount INTEGER NOT NULL DEFAULT 0,
  subtreeStart INTEGER,
  subtreeEnd INTEGER,
  subtreeCount INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS folders_by_parent ON folders (rootId, generation, parentId, nameKey);
CREATE UNIQUE INDEX IF NOT EXISTS folders_by_path ON folders (rootId, generation, relativePath);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  rootId TEXT NOT NULL,
  generation INTEGER NOT NULL,
  folderId TEXT NOT NULL,
  name TEXT NOT NULL,
  nameKey TEXT NOT NULL,
  ext TEXT NOT NULL,
  kind TEXT NOT NULL,
  sizeBytes INTEGER NOT NULL,
  mtimeMs INTEGER NOT NULL,
  fileDev TEXT NOT NULL,
  fileIno TEXT NOT NULL,
  seq INTEGER NOT NULL,
  globalRank INTEGER,
  localRank INTEGER,
  takenMs INTEGER,
  dateRank INTEGER,
  durationMs INTEGER,
  availability TEXT NOT NULL,
  thumbnailState TEXT NOT NULL,
  thumbKey TEXT,
  detectedMime TEXT,
  probe TEXT
);
CREATE INDEX IF NOT EXISTS media_by_seq ON media (rootId, generation, seq);
CREATE INDEX IF NOT EXISTS media_by_folder_seq ON media (rootId, generation, folderId, seq);
CREATE INDEX IF NOT EXISTS media_by_rank ON media (rootId, generation, globalRank);
CREATE INDEX IF NOT EXISTS media_by_folder_rank ON media (rootId, generation, folderId, localRank);
CREATE INDEX IF NOT EXISTS media_by_date
  ON media (rootId, generation, dateRank, globalRank, folderId, takenMs);
CREATE UNIQUE INDEX IF NOT EXISTS media_by_name ON media (rootId, generation, folderId, name);

CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rootId TEXT NOT NULL,
  generation INTEGER NOT NULL,
  mediaId TEXT,
  type TEXT NOT NULL,
  lane TEXT NOT NULL DEFAULT 'control',
  priority INTEGER NOT NULL,
  state TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  lastErrorCode TEXT,
  notBeforeMs INTEGER NOT NULL DEFAULT 0,
  updatedAtMs INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_queue ON jobs (state, lane, priority, id);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_by_media ON jobs (rootId, generation, mediaId, type)
  WHERE mediaId IS NOT NULL;

CREATE TABLE IF NOT EXISTS skipped (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rootId TEXT NOT NULL,
  generation INTEGER NOT NULL,
  relativePath TEXT NOT NULL,
  entryKind TEXT NOT NULL,
  reason TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS skipped_by_root ON skipped (rootId, generation, id);

CREATE TABLE IF NOT EXISTS service_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Video exports (spec 18.6). This table is their queue: they do not belong to a root or generation.
-- source, destinationPath and partPath hold absolute paths and never leave the server.
CREATE TABLE IF NOT EXISTS exports (
  id TEXT PRIMARY KEY,
  sessionId TEXT NOT NULL,
  mediaId TEXT NOT NULL,
  state TEXT NOT NULL,
  project TEXT NOT NULL,
  settings TEXT NOT NULL,
  source TEXT NOT NULL,
  destinationPath TEXT NOT NULL,
  label TEXT NOT NULL,
  insideRoot INTEGER NOT NULL,
  fileName TEXT NOT NULL,
  partPath TEXT,
  percent REAL NOT NULL DEFAULT 0,
  startedAtMs INTEGER,
  finishedAtMs INTEGER,
  remainingMs INTEGER,
  leaseUntilMs INTEGER NOT NULL,
  errorCode TEXT,
  createdAtMs INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS exports_by_state ON exports (state, createdAtMs);

-- Folders chosen to save exports in (spec 18.8). Pages only see the id and the label.
CREATE TABLE IF NOT EXISTS export_destinations (
  id TEXT PRIMARY KEY,
  sessionId TEXT NOT NULL,
  path TEXT NOT NULL,
  label TEXT NOT NULL,
  insideRoot INTEGER NOT NULL
);
`;

export const TABLES = [
  "sessions",
  "roots",
  "folders",
  "media",
  "jobs",
  "skipped",
  "service_state",
  "exports",
  "export_destinations",
] as const;
