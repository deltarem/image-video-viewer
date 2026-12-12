// Spike S4: which codec/container pairs play in Edge and Chrome on this PC.
// Headed browsers, because hardware decoders (HEVC) may be unavailable headless.
// Usage: npx tsx spikes/s4-playback.ts [baseUrl]   (server started with MEDIA_VIEWER_SPIKES=1,
//        media made by spikes/make-spike-media.ts)
import { chromium } from "@playwright/test";
import { readdirSync } from "node:fs";
import path from "node:path";

const base = process.argv[2] ?? "http://127.0.0.1:3210";
const clips = readdirSync(path.resolve(".spike-data/s3"))
  .filter((f) => /^[a-z0-9-]+\.(mp4|mov|webm)$/.test(f) && f !== "big-2gb.mp4")
  .sort();

const MIME: Record<string, string> = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};

type Result = {
  clip: string;
  canPlayType: string;
  outcome: "plays" | "error" | "no-video" | "stalled";
  errorCode: number | null;
  width: number;
  advancedS: number;
};

async function probe(channel: "msedge" | "chrome"): Promise<Result[]> {
  const browser = await chromium.launch({ channel, headless: false });
  const page = await browser.newPage();
  // tsx/esbuild wraps named inner functions in __name(); define it for code sent to the page.
  await page.addInitScript("globalThis.__name = (f) => f;");
  const results: Result[] = [];
  try {
    for (const clip of clips) {
      await page.goto(`${base}/spike/video?src=${clip}`);
      const r = await page.evaluate(async (mime) => {
        const v = document.querySelector<HTMLVideoElement>("#v")!;
        v.muted = true;
        const canPlayType = v.canPlayType(mime) || "(empty)";
        const ready = await new Promise<"ready" | "error" | "timeout">((resolve) => {
          if (v.readyState >= 3) return resolve("ready");
          v.addEventListener("canplay", () => resolve("ready"), { once: true });
          v.addEventListener("error", () => resolve("error"), { once: true });
          setTimeout(() => resolve("timeout"), 10000);
        });
        if (ready !== "ready") {
          return {
            canPlayType,
            outcome: ready === "error" ? "error" : "stalled",
            errorCode: v.error?.code ?? null,
            width: v.videoWidth,
            advancedS: 0,
          };
        }
        await v.play().catch(() => undefined);
        await new Promise((res) => setTimeout(res, 1200));
        const advancedS = v.currentTime;
        v.pause();
        const outcome = v.videoWidth === 0 ? "no-video" : advancedS > 0.3 ? "plays" : "stalled";
        return {
          canPlayType,
          outcome,
          errorCode: v.error?.code ?? null,
          width: v.videoWidth,
          advancedS,
        };
      }, MIME[clip.split(".").pop()!]!);
      results.push({ clip, ...(r as Omit<Result, "clip">) });
    }
  } finally {
    await browser.close();
  }
  return results;
}

async function main() {
  const all: Record<string, Result[]> = {};
  for (const channel of ["msedge", "chrome"] as const) all[channel] = await probe(channel);
  console.log("clip".padEnd(18), "edge".padEnd(28), "chrome");
  for (const clip of clips) {
    const cell = (c: "msedge" | "chrome") => {
      const r = all[c]!.find((x) => x.clip === clip)!;
      return `${r.outcome}${r.errorCode ? ` (err ${r.errorCode})` : ""} cpt=${r.canPlayType}`;
    };
    console.log(clip.padEnd(18), cell("msedge").padEnd(28), cell("chrome"));
  }
  console.log(JSON.stringify(all));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
