// GET /api/session: creates the session if missing and returns the CSRF token and active root (spec 8.2).
import { activeRootFor } from "@/server/catalogue/roots";
import { SESSION_COOKIE } from "@/server/config";
import { getServiceValue, serverDb } from "@/server/db/open";
import { hostAllowed } from "@/server/http/guard";
import { errorResponse, json } from "@/server/http/respond";
import { createSession, findSession, readCookie } from "@/server/session";
import { serverThumbs } from "@/server/thumbs/cache";
import type { SessionResponse } from "@/shared/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  if (!hostAllowed(request)) return errorResponse("bad_host");
  const db = serverDb();
  let session = findSession(db, readCookie(request.headers.get("cookie"), SESSION_COOKIE));
  const headers: Record<string, string> = {};
  if (!session) {
    session = createSession(db);
    headers["Set-Cookie"] = `${SESSION_COOKIE}=${session.id}; HttpOnly; SameSite=Strict; Path=/`;
  }
  const body: SessionResponse = {
    csrfToken: session.csrfToken,
    activeRoot: activeRootFor(db, session),
    tools: {
      ffmpeg: getServiceValue(db, "ffmpegAvailable") === "1",
      ffprobe: getServiceValue(db, "ffprobeAvailable") === "1",
    },
    thumbnailCacheBytes: serverThumbs().sizeBytes(),
  };
  return json(body, 200, headers);
}
