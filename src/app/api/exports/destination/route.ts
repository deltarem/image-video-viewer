// POST /api/exports/destination: the folder picker, for where to save a video (spec 18.8, 18.9).
import path from "node:path";
import { acquirePickerLock, releasePickerLock } from "@/server/catalogue/roots";
import { findSessionMedia } from "@/server/catalogue/sessionMedia";
import { appDataDir, PICKER_TIMEOUT_MS } from "@/server/config";
import { checkDestination } from "@/server/editing/destination";
import { addDestination, findDestination } from "@/server/editing/exports";
import { labelFor } from "@/server/editing/requests";
import { originalPath } from "@/server/files/openOriginal";
import { handleApi, readJson } from "@/server/http/guard";
import { ApiError, empty, json } from "@/server/http/respond";
import { getPicker } from "@/server/picker";
import { DestinationBody, type DestinationResponse } from "@/shared/editing/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleApi(request, { mutating: true }, async ({ db, session }) => {
    const parsed = DestinationBody.safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError("invalid_request");
    const item = findSessionMedia(db, session, parsed.data.mediaId);
    if (!item) throw new ApiError("not_found");
    const { startAt } = parsed.data;
    const start = startAt
      ? findDestination(db, session.id, startAt)?.path
      : path.dirname(originalPath(item));

    const { signal } = request;
    if (!acquirePickerLock(db, PICKER_TIMEOUT_MS + 60_000)) throw new ApiError("picker_busy");
    let result;
    try {
      result = await getPicker().pick(start, signal, "export");
    } finally {
      releasePickerLock(db);
    }
    if (result.status === "cancelled" || signal.aborted) return empty(204);
    if (result.status === "error") throw new ApiError("picker_unavailable");

    const folder = await checkDestination(result.path, result.driveType, appDataDir());
    if (!folder) throw new ApiError("destination_unavailable");
    const { label, insideRoot } = labelFor(db, session, folder);
    const row = addDestination(db, {
      sessionId: session.id,
      path: folder,
      label,
      insideRoot: insideRoot ? 1 : 0,
    });
    const body: DestinationResponse = { destinationId: row.id, label, insideRoot };
    return json(body, 201);
  });
}
