// PUT /api/session/viewer: tells the worker that the viewer is open (spec 8.2, 10.2).
import { handleApi, readJson } from "@/server/http/guard";
import { ApiError, empty } from "@/server/http/respond";
import { setViewerLease } from "@/server/session";
import { ViewerBody } from "@/shared/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function PUT(request: Request): Promise<Response> {
  return handleApi(request, { mutating: true }, async ({ db, session }) => {
    const body = ViewerBody.safeParse(await readJson(request));
    if (!body.success) throw new ApiError("invalid_request");
    setViewerLease(db, session.id, body.data.open);
    return empty(204);
  });
}
