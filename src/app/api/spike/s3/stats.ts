// Open/close counters for spike S3, shared across route modules through globalThis.
export type HandleStats = { opened: number; closed: number; aborts: number };

const g = globalThis as unknown as { __lmvS3Stats?: HandleStats };

export function handleStats(): HandleStats {
  g.__lmvS3Stats ??= { opened: 0, closed: 0, aborts: 0 };
  return g.__lmvS3Stats;
}
