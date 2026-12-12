// Open/close counters for spike S3, shared across route modules through globalThis.
export type HandleStats = {
  opened: number;
  closed: number;
  aborts: number;
  /** Requests whose signal was already aborted when the abort listener was attached. */
  preAborted: number;
  /** Ids of streams created but not yet closed, with their abort state. */
  live: Map<number, { preAborted: boolean; abortFired: boolean }>;
  nextId: number;
};

const g = globalThis as unknown as { __lmvS3Stats?: HandleStats };

export function handleStats(): HandleStats {
  g.__lmvS3Stats ??= { opened: 0, closed: 0, aborts: 0, preAborted: 0, live: new Map(), nextId: 1 };
  return g.__lmvS3Stats;
}
