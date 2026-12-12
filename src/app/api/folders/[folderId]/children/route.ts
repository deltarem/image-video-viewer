// GET /api/folders/{folderId}/children: immediate child folders in natural order (spec 8.2).
import { folderChildren } from "@/server/catalogue/folders";
import { handleApi } from "@/server/http/guard";
import { ApiError, json } from "@/server/http/respond";
import { FolderId } from "@/shared/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ folderId: string }> };

export function GET(request: Request, ctx: Ctx): Promise<Response> {
  return handleApi(request, {}, async ({ db, session }) => {
    const { folderId } = await ctx.params;
    if (!FolderId.safeParse(folderId).success) throw new ApiError("invalid_request");
    return json(folderChildren(db, session, folderId));
  });
}
