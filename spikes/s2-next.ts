// Spike S2: native modules and worker_threads inside Next.js route handlers.
// Usage: npx tsx spikes/s2-next.ts [baseUrl]   (server started with MEDIA_VIEWER_SPIKES=1)
const base = process.argv[2] ?? "http://127.0.0.1:3210";

async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const t = performance.now();
  const value = await fn();
  return { ms: Math.round(performance.now() - t), value };
}

const json = (r: Response) => r.json() as Promise<Record<string, unknown>>;

async function main() {
  const results: Record<string, unknown> = { base };

  // Warm up route compilation (dev mode compiles on first request).
  for (const p of ["/api/spike/s2/ping", "/api/spike/s2/read", "/api/spike/s2/native"])
    await fetch(base + p);
  await fetch(`${base}/api/spike/s2/write?value=warm`, { method: "POST" });

  // 1. Two route modules share state through SQLite.
  const value = `v-${Date.now()}`;
  await fetch(`${base}/api/spike/s2/write?value=${value}`, { method: "POST" });
  const read = await json(await fetch(`${base}/api/spike/s2/read`));
  const rows = read.rows as { v: string }[] | undefined;
  results.sharedState = {
    wrote: value,
    read: rows?.[0]?.v,
    ok: rows?.[0]?.v === value,
    threadId: read.threadId,
  };

  // 2. A slow query in one pool thread does not block another query or the event loop.
  const slow = timed(() => fetch(`${base}/api/spike/s2/read?delayMs=1500`).then(json));
  await new Promise((r) => setTimeout(r, 150));
  const [ping, fast] = await Promise.all([
    timed(() => fetch(`${base}/api/spike/s2/ping`).then(json)),
    timed(() => fetch(`${base}/api/spike/s2/read`).then(json)),
  ]);
  const slowDone = await slow;
  results.readPool = {
    slowMs: slowDone.ms,
    slowThread: slowDone.value.threadId,
    pingMsDuringSlow: ping.ms,
    fastReadMsDuringSlow: fast.ms,
    fastThread: fast.value.threadId,
    ok: ping.ms < 200 && fast.ms < 300 && slowDone.ms >= 1500,
  };

  // 3. koffi and Sharp.
  const native = await json(await fetch(`${base}/api/spike/s2/native`));
  results.native = native;

  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

export {};
