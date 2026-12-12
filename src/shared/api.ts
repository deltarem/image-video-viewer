// Request and response types shared by the server routes and the client (spec 8).

export type ActiveRoot = {
  rootId: string;
  generation: number;
  displayName: string;
  rootFolderId: string;
};

export type SessionResponse = {
  csrfToken: string;
  activeRoot: ActiveRoot | null;
  tools: { ffmpeg: boolean; ffprobe: boolean };
  thumbnailCacheBytes: number;
};

export type PickRequest = { startAt?: "lastFailed" };

export type PickResponse = ActiveRoot;

export type ScanStatus = "scanning" | "complete" | "failed" | "cancelled";

export type SkipReason = "access_denied" | "link" | "io_error" | "invalid_path";

export type SkippedEntry = {
  relativePath: string;
  entryKind: "folder" | "file";
  reason: SkipReason;
};

export type StatusResponse = {
  rootId: string;
  generation: number;
  sessionActiveRootId: string | null;
  sessionActiveGeneration: number | null;
  status: ScanStatus;
  failureCode: string | null;
  discoveredCount: number;
  onlineOnlyCount: number;
  ranksReady: boolean;
  restoreFolderId: string | null;
  workerAvailable: boolean;
  skipped: { count: number; entries: SkippedEntry[] };
};

export type FolderScanState = "pending" | "scanned" | "skipped";

export type FolderSummary = {
  id: string;
  name: string;
  relativePath: string;
  hasChildren: boolean;
  scanState: FolderScanState;
  skipReason: SkipReason | null;
};

export type FolderResponse = FolderSummary & {
  rootId: string;
  generation: number;
  ancestors: { id: string; name: string }[];
};

export type ChildrenResponse = {
  rootId: string;
  generation: number;
  folders: FolderSummary[];
};
