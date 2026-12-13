// GET /api/media/{mediaId}/frame?at=<seconds>: the picture shown above the seek bar (spec 12.4).
import { handleApi, queryParams } from "@/server/http/guard";
import { openRequested } from "@/server/http/original";
import { ApiError } from "@/server/http/respond";
import { videoFrame } from "@/server/playback/frame";
import { serverVideoTools, videoProbe } from "@/server/playback/info";
import { FrameQuery } from "@/shared/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mediaId: string }> };

export function GET(request: Request, ctx: Ctx): Promise<Response> {
  return handleApi(request, {}, async (api) => {
    const query = FrameQuery.safeParse(queryParams(request));
    if (!query.success) throw new ApiError("invalid_request");
    const tools = serverVideoTools();
    if (!tools) throw new ApiError("video_tools_unavailable");

    const original = await openRequested(api, (await ctx.params).mediaId);
    let probe;
    try {
      probe = await videoProbe(api.db, original);
    } finally {
      await original.opened.handle.close();
    }
    if (!probe?.videoCodec || probe.protected) throw new ApiError("thumbnail_failed");
    const { path } = original.opened;
    const frame = await videoFrame(tools.ffmpeg, path, query.data.at, request.signal);
    if (!frame) throw new ApiError("thumbnail_failed");
    return new Response(new Uint8Array(frame), { headers: { "Content-Type": "image/jpeg" } });
  });
}
