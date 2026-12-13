// GET and HEAD /api/media/{mediaId}/content: the original file, unchanged (spec 8.2, 12).
import { findSessionMedia, markLocal } from "@/server/catalogue/sessionMedia";
import { FileError, openOriginal } from "@/server/files/openOriginal";
import { contentResponse } from "@/server/http/content";
import { handleApi } from "@/server/http/guard";
import { ApiError } from "@/server/http/respond";
import { isOnlineOnlyAsync } from "@/shared/fileAttributes";
import { MediaId } from "@/shared/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mediaId: string }> };

function serve(request: Request, ctx: Ctx): Promise<Response> {
  return handleApi(request, {}, async ({ db, session }) => {
    const { mediaId } = await ctx.params;
    if (!MediaId.safeParse(mediaId).success) throw new ApiError("invalid_request");
    const item = findSessionMedia(db, session, mediaId);
    if (!item) throw new ApiError("not_found");
    let opened;
    try {
      opened = await openOriginal(item, isOnlineOnlyAsync);
    } catch (err) {
      throw err instanceof FileError ? new ApiError(err.code) : err;
    }
    try {
      if (item.availability === "online_only") markLocal(db, item);
    } catch (err) {
      await opened.handle.close();
      throw err;
    }
    return contentResponse(request, {
      handle: opened.handle,
      mime: opened.type.mime,
      size: item.sizeBytes,
    });
  });
}

export const GET = serve;
export const HEAD = serve;
