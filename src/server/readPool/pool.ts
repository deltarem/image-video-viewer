// Read pool: worker_threads holding read-only SQLite connections, so recursive and count
// queries never block the HTTP event loop (spec 3, plan T1.3).
import path from "node:path";
import type { Worker } from "node:worker_threads";
import type {
  MediaPageArgs,
  MediaPageResult,
  TimelineArgs,
  TimelineResult,
} from "../catalogue/media";
import type { ReadRequest, ReadResponse, ReadWork } from "./protocol";

// Turbopack treats `new Worker(<path>)` from a static worker_threads import as a bundling entry
// point and fails on a runtime path (spike S2). Getting the constructor at runtime keeps
// dist/read-pool.js an ordinary file loaded by Node.
function workerConstructor(): typeof Worker {
  return process.getBuiltinModule("node:worker_threads").Worker;
}

export class QueryAborted extends Error {
  constructor() {
    super("Query aborted");
    this.name = "AbortError";
  }
}

type Pending = {
  resolve: (r: ReadResponse) => void;
  reject: (err: Error) => void;
  slot: number;
};

export class ReadPool {
  private readonly workers: (Worker | null)[] = [];
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private nextSlot = 0;
  private closed = false;

  constructor(
    private readonly size = 2,
    private readonly entry = path.join(process.cwd(), "dist", "read-pool.js"),
  ) {
    for (let i = 0; i < size; i++) this.workers.push(this.spawn(i));
  }

  private spawn(slot: number): Worker {
    const WorkerCtor = workerConstructor();
    const w = new WorkerCtor(this.entry);
    w.on("message", (res: ReadResponse) => {
      const p = this.pending.get(res.id);
      if (!p) return; // aborted earlier; result discarded
      this.pending.delete(res.id);
      p.resolve(res);
    });
    // A crashed thread fails its in-flight queries and is replaced.
    w.on("exit", () => {
      for (const [id, p] of this.pending) {
        if (p.slot === slot) {
          this.pending.delete(id);
          p.reject(new Error("Read pool thread exited"));
        }
      }
      if (!this.closed) this.workers[slot] = this.spawn(slot);
    });
    w.unref();
    return w;
  }

  /**
   * Sends a request to the next thread. An aborted request rejects at once; better-sqlite3 cannot
   * interrupt a running statement, so its result is discarded when it arrives.
   */
  private send(
    dbPath: string,
    work: ReadWork,
    options: { signal?: AbortSignal; delayMs?: number },
  ): Promise<ReadResponse> {
    if (options.signal?.aborted) return Promise.reject(new QueryAborted());
    const id = this.nextId++;
    const slot = this.nextSlot++ % this.size;
    const worker = this.workers[slot]!;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, slot });
      options.signal?.addEventListener(
        "abort",
        () => {
          if (this.pending.delete(id)) reject(new QueryAborted());
        },
        { once: true },
      );
      const req: ReadRequest = { id, dbPath, delayMs: options.delayMs, ...work };
      worker.postMessage(req);
    });
  }

  /** Runs one read-only statement. */
  async query<Row = unknown>(
    dbPath: string,
    sql: string,
    params: unknown[] = [],
    options: { signal?: AbortSignal; delayMs?: number } = {},
  ): Promise<{ ok: true; rows: Row[]; threadId: number } | { ok: false; threadId: number }> {
    const res = await this.send(dbPath, { kind: "sql", sql, params }, options);
    if (!res.ok) return { ok: false, threadId: res.threadId };
    return { ok: true, rows: "rows" in res ? (res.rows as Row[]) : [], threadId: res.threadId };
  }

  /**
   * Reads one page of media (spec 7). Expected failures come back as codes rather than thrown
   * ApiErrors: the pool is shared by every route module, and each has its own ApiError class.
   */
  async mediaPage(
    dbPath: string,
    args: MediaPageArgs,
    options: { signal?: AbortSignal } = {},
  ): Promise<MediaPageResult> {
    const res = await this.send(dbPath, { kind: "media", args }, options);
    if (res.ok && "media" in res) return res.media;
    throw new Error("Media query failed");
  }

  /** Reads the months of a selection (spec 8.5). */
  async timeline(
    dbPath: string,
    args: TimelineArgs,
    options: { signal?: AbortSignal } = {},
  ): Promise<TimelineResult> {
    const res = await this.send(dbPath, { kind: "timeline", args }, options);
    if (res.ok && "timeline" in res) return res.timeline;
    throw new Error("Timeline query failed");
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all(this.workers.map((w) => w?.terminate()));
  }
}

// One pool per server process, on globalThis because Next.js may load separate module
// instances per route (spec 3.2).
const g = globalThis as unknown as { __lmvReadPool?: ReadPool };
export function getReadPool(): ReadPool {
  g.__lmvReadPool ??= new ReadPool();
  return g.__lmvReadPool;
}
