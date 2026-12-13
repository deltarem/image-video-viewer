// GET /api/folders/{folderId}/media: one page of media in discovery or natural order (spec 8.4).
import { cataloguePath } from "@/server/config";
import { handleApi, queryParams } from "@/server/http/guard";
import { ApiError, json } from "@/server/http/respond";
import { getReadPool } from "@/server/readPool/pool";
import { FolderId, MediaQuery } from "@/shared/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ folderId: string }> };

export function GET(request: Request, ctx: Ctx): Promise<Response> {
  return handleApi(request, {}, async ({ session }) => {
    const { folderId } = await ctx.params;
    const query = MediaQuery.safeParse(queryParams(request));
    if (!FolderId.safeParse(folderId).success || !query.success)
      throw new ApiError("invalid_request");
    const result = await getReadPool().mediaPage(
      cataloguePath(),
      { sessionId: session.id, folderId, ...query.data },
      { signal: request.signal },
    );
    if (!result.ok) throw new ApiError(result.code);
    return json(result.page);
  });
}
