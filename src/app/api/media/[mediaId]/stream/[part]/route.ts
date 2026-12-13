// GET /api/media/{mediaId}/stream/index.m3u8 and .../{n}.ts: a video the browser cannot play,
// converted while it is watched (spec 12.3). The playlist is complete from the start, so the
// player can seek anywhere; segments are made when they are asked for.
import { handleApi } from "@/server/http/guard";
import { openRequested } from "@/server/http/original";
import { ApiError } from "@/server/http/respond";
import { convertedSegment, SEGMENT_S } from "@/server/playback/conversion";
import { serverVideoTools, videoProbe } from "@/server/playback/info";
import { StreamPart } from "@/shared/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mediaId: string; part: string }> };

function playlist(seconds: number): string {
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    `#EXT-X-TARGETDURATION:${SEGMENT_S}`,
    "#EXT-X-PLAYLIST-TYPE:VOD",
    "#EXT-X-MEDIA-SEQUENCE:0",
  ];
  for (let n = 0; n * SEGMENT_S < seconds; n++)
    lines.push(`#EXTINF:${Math.min(SEGMENT_S, seconds - n * SEGMENT_S).toFixed(3)},`, `${n}.ts`);
  return [...lines, "#EXT-X-ENDLIST", ""].join("\n");
}

export function GET(request: Request, ctx: Ctx): Promise<Response> {
  return handleApi(request, {}, async (api) => {
    const { mediaId, part } = await ctx.params;
    const wanted = StreamPart.safeParse(part);
    if (!wanted.success) throw new ApiError("invalid_request");
    const tools = serverVideoTools();
    if (!tools) throw new ApiError("video_tools_unavailable");

    const original = await openRequested(api, mediaId);
    let probe;
    try {
      probe = await videoProbe(api.db, original);
    } finally {
      await original.opened.handle.close();
    }
    if (!probe?.videoCodec || probe.protected || !probe.durationMs)
      throw new ApiError("conversion_failed");
    const seconds = probe.durationMs / 1000;
    if (wanted.data === "index.m3u8")
      return new Response(playlist(seconds), {
        headers: { "Content-Type": "application/vnd.apple.mpegurl" },
      });

    if (wanted.data * SEGMENT_S >= seconds) throw new ApiError("not_found");
    const data = await convertedSegment(
      mediaId,
      {
        ffmpeg: tools.ffmpeg,
        file: original.opened.path,
        container: probe.container,
        videoCodec: probe.videoCodec,
        interlaced: probe.interlaced,
      },
      wanted.data,
      request.signal,
    );
    if (!data) throw new ApiError("conversion_failed");
    return new Response(new Uint8Array(data), { headers: { "Content-Type": "video/mp2t" } });
  });
}
