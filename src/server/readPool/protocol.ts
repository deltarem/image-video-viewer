// Messages exchanged between the Next.js server and read-pool threads (spec 3, "Read pool").

export type ReadRequest = {
  id: number;
  dbPath: string;
  sql: string;
  params: unknown[];
  /** Test hook: busy-wait this many ms inside the thread before querying. */
  delayMs?: number;
};

export type ReadResponse =
  | { id: number; ok: true; rows: unknown[]; threadId: number }
  | { id: number; ok: false; error: string; threadId: number };
