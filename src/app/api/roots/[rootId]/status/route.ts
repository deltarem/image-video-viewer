// GET /api/roots/{rootId}/status (spec 8.3).
import { noteIfRootReturned, scanStatus } from "@/server/catalogue/roots";
import { handleApi } from "@/server/http/guard";
import { ApiError, json } from "@/server/http/respond";
import { RootId } from "@/shared/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ rootId: string }> };

export function GET(request: Request, ctx: Ctx): Promise<Response> {
  return handleApi(request, {}, async ({ db, session }) => {
    const { rootId } = await ctx.params;
    if (!RootId.safeParse(rootId).success) throw new ApiError("invalid_request");
    if (rootId === session.activeRootId) await noteIfRootReturned(db, rootId);
    return json(scanStatus(db, session, rootId));
  });
}
