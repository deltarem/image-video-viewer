// POST /api/roots/{rootId}/refresh: scans the root again as a new generation (spec 6.5).
import { refreshRoot } from "@/server/catalogue/roots";
import { handleApi, readJson } from "@/server/http/guard";
import { ApiError, json } from "@/server/http/respond";
import { RefreshBody, RootId } from "@/shared/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ rootId: string }> };

export function POST(request: Request, ctx: Ctx): Promise<Response> {
  return handleApi(request, { mutating: true }, async ({ db, session }) => {
    const { rootId } = await ctx.params;
    const body = RefreshBody.safeParse(await readJson(request));
    if (!RootId.safeParse(rootId).success || !body.success) throw new ApiError("invalid_request");
    return json(refreshRoot(db, session, rootId, body.data.selectedFolderId), 202);
  });
}
