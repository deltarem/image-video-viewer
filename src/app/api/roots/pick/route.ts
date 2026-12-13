// POST /api/roots/pick: opens the folder picker, validates and switches roots (spec 5.2, 5.3).
import {
  acquirePickerLock,
  commitNewRoot,
  rememberFailedPick,
  releasePickerLock,
} from "@/server/catalogue/roots";
import { appDataDir, PICKER_TIMEOUT_MS } from "@/server/config";
import { handleApi, readJson } from "@/server/http/guard";
import { ApiError, empty, json } from "@/server/http/respond";
import { getPicker } from "@/server/picker";
import { validateRoot } from "@/server/roots/validate";
import type { PickResponse } from "@/shared/api";
import { PickBody } from "@/shared/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleApi(request, { mutating: true }, async ({ db, session }) => {
    const parsed = PickBody.safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError("invalid_request");
    const startAt =
      parsed.data.startAt === "lastFailed" ? (session.lastFailedPick ?? undefined) : undefined;

    // A page that was closed or reloaded can't use the answer. Its dialog closes with it, so that it
    // doesn't block the next pick.
    const { signal } = request;
    // The lock outlives the picker's own timeout so a stuck process cannot leave it held forever.
    if (!acquirePickerLock(db, PICKER_TIMEOUT_MS + 60_000)) throw new ApiError("picker_busy");
    let result;
    try {
      result = await getPicker().pick(startAt, signal);
    } finally {
      releasePickerLock(db);
    }

    if (result.status === "cancelled" || signal.aborted) return empty(204);
    if (result.status === "error") throw new ApiError("picker_unavailable");

    const valid = await validateRoot(result.path, result.driveType, appDataDir());
    if (!valid.ok) {
      rememberFailedPick(db, session, result.path);
      throw new ApiError(valid.code);
    }
    const root: PickResponse = commitNewRoot(db, session, valid.canonicalPath, valid.displayName);
    return json(root, 201);
  });
}
