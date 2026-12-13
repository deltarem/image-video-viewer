// GET and HEAD /api/media/{mediaId}/content: the original file, unchanged (spec 8.2, 12).
import { contentResponse } from "@/server/http/content";
import { handleApi } from "@/server/http/guard";
import { openRequested } from "@/server/http/original";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mediaId: string }> };

function serve(request: Request, ctx: Ctx): Promise<Response> {
  return handleApi(request, {}, async (api) => {
    const { item, opened } = await openRequested(api, (await ctx.params).mediaId);
    return contentResponse(request, {
      handle: opened.handle,
      mime: opened.type.mime,
      size: item.sizeBytes,
    });
  });
}

export const GET = serve;
export const HEAD = serve;
