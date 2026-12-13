// DELETE /api/media/{mediaId}/stream: the viewer has left the video, so FFmpeg stops (spec 12.3).
import { handleApi } from "@/server/http/guard";
import { ApiError, empty } from "@/server/http/respond";
import { stopConversion } from "@/server/playback/conversion";
import { MediaId } from "@/shared/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mediaId: string }> };

export function DELETE(request: Request, ctx: Ctx): Promise<Response> {
  return handleApi(request, { mutating: true }, async () => {
    const { mediaId } = await ctx.params;
    if (!MediaId.safeParse(mediaId).success) throw new ApiError("invalid_request");
    stopConversion(mediaId);
    return empty(204);
  });
}
