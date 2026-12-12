// Spike S3 (browser part): seeking in a 2+ GB MP4 served by a Route Handler without
// Content-Length (Next.js strips it), in Edge and Chrome. Checks seeks complete, playback
// advances after seeks, and every file handle is closed afterwards.
// Usage: npx tsx spikes/s3-browser.ts [baseUrl]   (server started with MEDIA_VIEWER_SPIKES=1,
//        media made by spikes/make-spike-media.ts)
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://127.0.0.1:3210";
const SRC = process.env.S3_SRC ?? "big-2gb.mp4";
const SEEKS = 20;

type Stats = { opened: number; closed: number; open: number; aborts: number };
const stats = async (): Promise<Stats> =>
  (await fetch(`${base}/api/spike/s3/stats`)).json() as Promise<Stats>;

async function run(channel: "msedge" | "chrome") {
  const before = await stats();
  const browser = await chromium.launch({ channel, headless: false });
  const page = await browser.newPage();
  // tsx/esbuild wraps named inner functions in __name(); define it for code sent to the page.
  await page.addInitScript("globalThis.__name = (f) => f;");
  const statuses: Record<string, number> = {};
  page.on("response", (r) => {
    if (r.url().includes("/api/spike/s3/media/"))
      statuses[r.status()] = (statuses[r.status()] ?? 0) + 1;
  });
  try {
    await page.goto(`${base}/spike/video?src=${SRC}`);
    const meta = await page.evaluate(
      () =>
        new Promise<{ duration: number; error: number | null }>((resolve) => {
          const v = document.querySelector<HTMLVideoElement>("#v")!;
          const done = () => resolve({ duration: v.duration, error: v.error?.code ?? null });
          if (v.readyState >= 1) done();
          v.addEventListener("loadedmetadata", done, { once: true });
          v.addEventListener("error", done, { once: true });
          setTimeout(done, 20000);
        }),
    );
    if (!Number.isFinite(meta.duration)) return { channel, ok: false, meta, statuses };

    const seekTimes: number[] = [];
    let failedSeeks = 0;
    for (let i = 0; i < SEEKS; i++) {
      const target = Math.random() * (meta.duration - 5);
      const r = await page.evaluate(
        (t) =>
          new Promise<{ ms: number; ok: boolean }>((resolve) => {
            const v = document.querySelector<HTMLVideoElement>("#v")!;
            const start = performance.now();
            const timer = setTimeout(
              () => resolve({ ms: performance.now() - start, ok: false }),
              15000,
            );
            v.addEventListener(
              "seeked",
              () => {
                const check = () => {
                  if (v.readyState >= 2) {
                    clearTimeout(timer);
                    resolve({ ms: performance.now() - start, ok: Math.abs(v.currentTime - t) < 2 });
                  } else requestAnimationFrame(check);
                };
                check();
              },
              { once: true },
            );
            v.currentTime = t;
          }),
        target,
      );
      if (r.ok) seekTimes.push(r.ms);
      else failedSeeks++;
    }

    // Playback advances after the last seek.
    const advanced = await page.evaluate(async () => {
      const v = document.querySelector<HTMLVideoElement>("#v")!;
      v.muted = true;
      const t0 = v.currentTime;
      await v.play().catch(() => undefined);
      await new Promise((r) => setTimeout(r, 1500));
      v.pause();
      return v.currentTime - t0;
    });

    await page.goto("about:blank");
    await browser.close();
    await new Promise((r) => setTimeout(r, 2000));
    const after = await stats();
    seekTimes.sort((a, b) => a - b);
    return {
      channel,
      ok: failedSeeks === 0 && advanced > 0.5 && after.open === 0,
      durationS: Math.round(meta.duration),
      seeks: SEEKS,
      failedSeeks,
      seekMsMedian: Math.round(seekTimes[Math.floor(seekTimes.length / 2)] ?? -1),
      seekMsMax: Math.round(seekTimes[seekTimes.length - 1] ?? -1),
      playbackAdvancedS: Number(advanced.toFixed(2)),
      responses: statuses,
      handlesOpened: after.opened - before.opened,
      handlesOpenAfterClose: after.open,
    };
  } finally {
    if (browser.isConnected()) await browser.close();
  }
}

async function main() {
  for (const channel of ["msedge", "chrome"] as const)
    console.log(JSON.stringify(await run(channel)));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
