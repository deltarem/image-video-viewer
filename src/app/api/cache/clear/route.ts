// POST /api/cache/clear: deletes every stored preview (spec 8.2, 11.2).
import { forgetThumbnails } from "@/server/catalogue/thumbnails";
import { handleApi, readJson } from "@/server/http/guard";
import { ApiError, empty } from "@/server/http/respond";
import { serverThumbs } from "@/server/thumbs/cache";
import { EmptyBody } from "@/shared/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleApi(request, { mutating: true }, async ({ db }) => {
    if (!EmptyBody.safeParse(await readJson(request)).success)
      throw new ApiError("invalid_request");
    await serverThumbs().clear();
    await forgetThumbnails(db);
    return empty(204);
  });
}
