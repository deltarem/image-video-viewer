// Spike S3 (HTTP part): range responses and handle cleanup against a 2.2 GB file.
// Usage: npx tsx spikes/s3-http.ts [baseUrl]   (server started with MEDIA_VIEWER_SPIKES=1)
import { existsSync } from "node:fs";
import { mkdir, open } from "node:fs/promises";
import path from "node:path";

const base = process.argv[2] ?? "http://127.0.0.1:3210";
const FILE = path.resolve(".spike-data/s3/big.bin");
const SIZE = 2.2 * 1024 ** 3;
const url = `${base}/api/spike/s3/media/big.bin`;

async function ensureFile(): Promise<number> {
  await mkdir(path.dirname(FILE), { recursive: true });
  if (!existsSync(FILE)) {
    const h = await open(FILE, "w");
    await h.truncate(Math.floor(SIZE)); // sets the length; NTFS zero-fills lazily
    await h.close();
  }
  const h = await open(FILE, "r");
  const size = (await h.stat()).size;
  await h.close();
  return size;
}

type Check = { name: string; ok: boolean; detail: string };

/** Fetches, reads at most maxBytes of the body, then aborts. */
async function probe(init: RequestInit & { range?: string }, maxBytes = 1024 * 1024) {
  const ac = new AbortController();
  const headers: Record<string, string> = {};
  if (init.range) headers.Range = init.range;
  const res = await fetch(url, { ...init, headers, signal: ac.signal });
  let read = 0;
  if (res.body) {
    const reader = res.body.getReader();
    try {
      while (read < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        read += value.byteLength;
      }
    } catch {
      // aborted
    }
    ac.abort();
  }
  return { status: res.status, headers: res.headers, read };
}

async function stats() {
  return (await (await fetch(`${base}/api/spike/s3/stats`)).json()) as {
    opened: number;
    closed: number;
    open: number;
    aborts: number;
  };
}

async function main() {
  const size = await ensureFile();
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

  let r = await probe({});
  add(
    "no Range -> 200 full length",
    r.status === 200 && r.headers.get("content-length") === String(size),
    `${r.status} len=${r.headers.get("content-length")}`,
  );

  r = await probe({ range: "bytes=0-99" });
  add(
    "bytes=0-99 -> 206, 100 bytes",
    r.status === 206 && r.read === 100 && r.headers.get("content-range") === `bytes 0-99/${size}`,
    `${r.status} read=${r.read} ${r.headers.get("content-range")}`,
  );

  const hi = 2 ** 31 + 7;
  r = await probe({ range: `bytes=${hi}-${hi + 99}` });
  add(
    "range beyond 2 GiB -> 206",
    r.status === 206 && r.read === 100,
    `${r.status} read=${r.read} ${r.headers.get("content-range")}`,
  );

  r = await probe({ range: `bytes=${size - 10}-` });
  add(
    "open-ended -> 206, 10 bytes",
    r.status === 206 && r.read === 10,
    `${r.status} read=${r.read}`,
  );

  r = await probe({ range: "bytes=-500" });
  add(
    "suffix -500 -> 206, 500 bytes",
    r.status === 206 &&
      r.read === 500 &&
      r.headers.get("content-range") === `bytes ${size - 500}-${size - 1}/${size}`,
    `${r.status} read=${r.read}`,
  );

  r = await probe({ range: `bytes=${size}-` });
  add(
    "unsatisfiable -> 416 with bytes */size",
    r.status === 416 && r.headers.get("content-range") === `bytes */${size}`,
    `${r.status} ${r.headers.get("content-range")}`,
  );

  r = await probe({ range: "bytes=0-1,5-6" });
  add("multi-range -> 200 full", r.status === 200, `${r.status}`);

  r = await probe({ range: "bytes=abc" });
  add("malformed -> 200 full", r.status === 200, `${r.status}`);

  r = await probe({ method: "HEAD" });
  add(
    "HEAD -> 200, length, no body",
    r.status === 200 && r.headers.get("content-length") === String(size) && r.read === 0,
    `${r.status} len=${r.headers.get("content-length")} read=${r.read}`,
  );

  // 300 random ranges, half aborted early, then every handle must be closed.
  const before = await stats();
  for (let i = 0; i < 300; i++) {
    const start = Math.floor(Math.random() * (size - 4 * 1024 * 1024));
    await probe({ range: `bytes=${start}-` }, i % 2 ? 64 * 1024 : 2 * 1024 * 1024);
  }
  await new Promise((res) => setTimeout(res, 1000));
  const after = await stats();
  add(
    "300 seeks/aborts -> no open handles",
    after.open === 0 && after.opened - before.opened === 300,
    `opened +${after.opened - before.opened}, closed +${after.closed - before.closed}, open=${after.open}, aborts=${after.aborts}`,
  );

  for (const c of checks) console.log(`${c.ok ? "OK  " : "FAIL"} ${c.name.padEnd(42)} ${c.detail}`);
  console.log(`failures: ${checks.filter((c) => !c.ok).length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
