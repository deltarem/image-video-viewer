// Messages exchanged between the Next.js server and read-pool threads (spec 3, "Read pool").
import type {
  MediaPageArgs,
  MediaPageResult,
  TimelineArgs,
  TimelineResult,
} from "../catalogue/media";

type Base = {
  id: number;
  dbPath: string;
  /** Test hook: busy-wait this many ms inside the thread before querying. */
  delayMs?: number;
};

export type ReadWork =
  | { kind: "sql"; sql: string; params: unknown[] }
  | { kind: "media"; args: MediaPageArgs }
  | { kind: "timeline"; args: TimelineArgs };

export type ReadRequest = Base & ReadWork;

export type ReadResponse =
  | { id: number; ok: true; rows: unknown[]; threadId: number }
  | { id: number; ok: true; media: MediaPageResult; threadId: number }
  | { id: number; ok: true; timeline: TimelineResult; threadId: number }
  | { id: number; ok: false; error: string; threadId: number };
