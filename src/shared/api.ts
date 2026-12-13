// Request and response types shared by the server routes and the client (spec 8).
import type { MediaKind } from "./mediaTypes";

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

export type RefreshRequest = { selectedFolderId?: string };

export type RefreshResponse = {
  generation: number;
  rootFolderId: string;
  /** Relative path of the folder the new scan looks for, to select it again (spec 6.5). */
  restorePath: string | null;
};

export type ScanStatus = "scanning" | "complete" | "failed" | "cancelled";

export type SkipReason = "access_denied" | "link" | "io_error" | "invalid_path";

export type SkippedEntry = {
  relativePath: string;
  entryKind: "folder" | "file";
  reason: SkipReason;
};

/** Whether the items can be sorted by date yet (spec 6.8). */
export type DatesState = "pending" | "ready" | "failed";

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
  datesState: DatesState;
  /** Items whose date is known so far. */
  datedCount: number;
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

export type MediaOrder = "discovery" | "natural" | "date";

export type ThumbnailState = "pending" | "ready" | "failed" | "unavailable";

export type MediaItem = {
  id: string;
  folderId: string;
  name: string;
  /** Folder of the file relative to the root, "" for the root itself. */
  relativeFolder: string;
  kind: MediaKind;
  durationMs: number | null;
  availability: "local" | "online_only";
  thumbnailState: ThumbnailState;
};

/** One page of a folder's media (spec 8.4). Positions are one-based within the selection. */
export type MediaPageResponse = {
  items: MediaItem[];
  firstPosition: number;
  totalFound: number;
  /** Media in the folder and everything below it, whatever `recursive` says (spec 9.7). */
  totalInSubtree: number;
  nextCursor: string | null;
  previousCursor: string | null;
  order: MediaOrder;
  scanState: ScanStatus;
  anchorPosition: number | null;
  rootId: string;
  generation: number;
};

/** Where each month of a selection begins in date order, newest first (spec 8.5). */
export type TimelineResponse = {
  rootId: string;
  generation: number;
  /** `month` is "2002-04". `firstPosition` is one-based, as in MediaPageResponse. */
  months: { month: string; firstPosition: number }[];
};
