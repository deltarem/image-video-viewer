// GET /api/media/{mediaId}/playback: what is inside a video, so that the browser can tell whether
// it plays the original or needs the converted stream (spec 8.2, 10.4).
import { handleApi } from "@/server/http/guard";
import { openRequested } from "@/server/http/original";
import { json } from "@/server/http/respond";
import { serverVideoTools, videoProbe } from "@/server/playback/info";
import type { PlaybackResponse, VideoInfo } from "@/shared/playback";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mediaId: string }> };

export function GET(request: Request, ctx: Ctx): Promise<Response> {
  return handleApi(request, {}, async (api) => {
    const original = await openRequested(api, (await ctx.params).mediaId);
    try {
      const probe = await videoProbe(api.db, original);
      let info: VideoInfo | null = null;
      if (probe) {
        const { container, videoCodec, audioCodec, width, height, durationMs, frameRate } = probe;
        info = {
          container,
          videoCodec,
          audioCodec,
          width,
          height,
          durationMs,
          protected: probe.protected,
          frameRate,
        };
      }
      return json({ info, tools: serverVideoTools() !== null } satisfies PlaybackResponse);
    } finally {
      await original.opened.handle.close();
    }
  });
}
