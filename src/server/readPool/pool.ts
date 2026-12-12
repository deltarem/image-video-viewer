// Minimal read pool used by spike S2. Phase 1 (plan T1.3) hardens this with typed queries and aborts.
import path from "node:path";
import type { Worker } from "node:worker_threads";
import type { ReadRequest, ReadResponse } from "./protocol";

// Turbopack treats `new Worker(<path>)` from a static worker_threads import as a bundling entry
// point and fails on a runtime path (spike S2). Getting the constructor at runtime keeps
// dist/read-pool.js an ordinary file loaded by Node.
function workerConstructor(): typeof Worker {
  return process.getBuiltinModule("node:worker_threads").Worker;
}

type Pending = { resolve: (r: ReadResponse) => void };

export class ReadPool {
  private readonly workers: Worker[] = [];
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private nextWorker = 0;

  constructor(size = 2, entry = path.join(process.cwd(), "dist", "read-pool.js")) {
    const WorkerCtor = workerConstructor();
    for (let i = 0; i < size; i++) {
      const w = new WorkerCtor(entry);
      w.on("message", (res: ReadResponse) => {
        this.pending.get(res.id)?.resolve(res);
        this.pending.delete(res.id);
      });
      w.unref();
      this.workers.push(w);
    }
  }

  query(
    dbPath: string,
    sql: string,
    params: unknown[] = [],
    delayMs?: number,
  ): Promise<ReadResponse> {
    const id = this.nextId++;
    const worker = this.workers[this.nextWorker++ % this.workers.length]!;
    return new Promise((resolve) => {
      this.pending.set(id, { resolve });
      const req: ReadRequest = { id, dbPath, sql, params, delayMs };
      worker.postMessage(req);
    });
  }

  async close(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.terminate()));
  }
}

// One pool per server process. Stored on globalThis because Next.js may load separate
// module instances per route (spec 3.2); the pool holds no state that must be shared.
const g = globalThis as unknown as { __lmvReadPool?: ReadPool };
export function getReadPool(): ReadPool {
  g.__lmvReadPool ??= new ReadPool();
  return g.__lmvReadPool;
}
