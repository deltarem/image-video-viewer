// GET /api/media/{mediaId}/thumbnail: the preview, or 202 while it is being made (spec 8.2).
import { requestThumbnail } from "@/server/catalogue/thumbnails";
import { handleApi, queryParams } from "@/server/http/guard";
import { ApiError } from "@/server/http/respond";
import { serverThumbs } from "@/server/thumbs/cache";
import { isOnlineOnlyAsync } from "@/shared/fileAttributes";
import { MediaId, ThumbnailQuery } from "@/shared/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mediaId: string }> };

export function GET(request: Request, ctx: Ctx): Promise<Response> {
  return handleApi(request, {}, async ({ db, session }) => {
    const { mediaId } = await ctx.params;
    const query = ThumbnailQuery.safeParse(queryParams(request));
    if (!MediaId.safeParse(mediaId).success || !query.success)
      throw new ApiError("invalid_request");
    const result = await requestThumbnail(
      { db, cache: serverThumbs(), isOnlineOnly: isOnlineOnlyAsync },
      session,
      mediaId,
      query.data.priority,
    );
    switch (result.state) {
      case "error":
        throw new ApiError(result.code);
      case "queued":
        return new Response(null, { status: 202, headers: { "Retry-After": "1" } });
      case "ready": {
        const headers: Record<string, string> = { "Content-Type": "image/webp" };
        // Probing happens with the thumbnail, so this is where a card learns the duration.
        if (result.durationMs !== null) headers["X-Duration-Ms"] = String(result.durationMs);
        return new Response(new Uint8Array(result.data), { headers });
      }
    }
  });
}
