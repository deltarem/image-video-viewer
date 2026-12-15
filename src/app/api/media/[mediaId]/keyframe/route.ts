// GET /api/media/{mediaId}/keyframe?near=<ms>: where a copied trim would start (spec 18.4, 18.9).
import { keyframeMs, nearestKeyframe } from "@/server/editing/keyframes";
import { editableOriginal } from "@/server/editing/requests";
import { handleApi, queryParams } from "@/server/http/guard";
import { ApiError, json } from "@/server/http/respond";
import { serverVideoTools } from "@/server/playback/info";
import { KeyframeQuery, type KeyframeResponse } from "@/shared/editing/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mediaId: string }> };

export function GET(request: Request, ctx: Ctx): Promise<Response> {
  return handleApi(request, {}, async (api) => {
    const query = KeyframeQuery.safeParse(queryParams(request));
    if (!query.success) throw new ApiError("invalid_request");
    const { edit } = await editableOriginal(api, (await ctx.params).mediaId);
    if (query.data.near > edit.durationMs) throw new ApiError("invalid_request");
    const tools = serverVideoTools();
    if (!tools) throw new ApiError("video_tools_unavailable");
    const key = await nearestKeyframe(
      tools.ffprobe,
      edit.path,
      edit.startSeconds,
      query.data.near,
      request.signal,
    ).catch(() => null);
    if (!key) throw new ApiError("not_editable");
    const body: KeyframeResponse = { ms: keyframeMs(key, edit.startSeconds) };
    return json(body);
  });
}
