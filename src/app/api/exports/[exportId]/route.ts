// GET /api/exports/{id}: progress, which also renews the lease; DELETE cancels (spec 18.6, 18.7).
import { cancelExport, readExportStatus } from "@/server/editing/exports";
import { handleApi } from "@/server/http/guard";
import { ApiError, empty, json } from "@/server/http/respond";
import { ExportId } from "@/shared/editing/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ exportId: string }> };

async function exportIdOf(ctx: Ctx): Promise<string> {
  const { exportId } = await ctx.params;
  if (!ExportId.safeParse(exportId).success) throw new ApiError("invalid_request");
  return exportId;
}

export function GET(request: Request, ctx: Ctx): Promise<Response> {
  return handleApi(request, {}, async ({ db, session }) => {
    const status = readExportStatus(db, session.id, await exportIdOf(ctx));
    if (!status) throw new ApiError("not_found");
    return json(status);
  });
}

export function DELETE(request: Request, ctx: Ctx): Promise<Response> {
  return handleApi(request, { mutating: true }, async ({ db, session }) => {
    if (!cancelExport(db, session.id, await exportIdOf(ctx))) throw new ApiError("not_found");
    return empty(202);
  });
}
