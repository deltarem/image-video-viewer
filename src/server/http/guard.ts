// Common checks for every API route (spec 8.1): Host, session, Origin and CSRF token.
import { timingSafeEqual } from "node:crypto";
import { allowedHosts, SESSION_COOKIE } from "../config";
import { serverDb, type Db } from "../db/open";
import { findSession, readCookie, type SessionRow } from "../session";
import { ApiError, errorResponse, withSecurityHeaders } from "./respond";

export type ApiContext = { db: Db; session: SessionRow; request: Request };

type Options = { mutating?: boolean };

function requestHost(request: Request): string {
  return request.headers.get("host") ?? new URL(request.url).host;
}

export function hostAllowed(request: Request): boolean {
  return allowedHosts().includes(requestHost(request).toLowerCase());
}

function originAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  return allowedHosts().some((h) => origin.toLowerCase() === `http://${h}`);
}

function tokensMatch(a: string | null, b: string): boolean {
  if (!a) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Wraps a route handler with the spec 8.1 checks and maps thrown ApiErrors to JSON errors. */
export async function handleApi(
  request: Request,
  options: Options,
  handler: (ctx: ApiContext) => Promise<Response> | Response,
): Promise<Response> {
  try {
    if (!hostAllowed(request)) return errorResponse("bad_host");
    const db = serverDb();
    const session = findSession(db, readCookie(request.headers.get("cookie"), SESSION_COOKIE));
    if (!session) return errorResponse("unauthorized");
    if (options.mutating) {
      if (
        !originAllowed(request) ||
        !tokensMatch(request.headers.get("x-csrf-token"), session.csrfToken)
      ) {
        return errorResponse("csrf_failed");
      }
    }
    return withSecurityHeaders(await handler({ db, session, request }));
  } catch (err) {
    if (err instanceof ApiError) return errorResponse(err.code, err.extra);
    // The client went away, for example while scrolling; nobody reads this response.
    if (request.signal.aborted) return errorResponse("internal_error");
    // Never log paths; the message of an fs error can contain one.
    console.error(`API error on ${new URL(request.url).pathname}: ${(err as Error).name}`);
    return errorResponse("internal_error");
  }
}

/** The query string as an object, for zod. A repeated parameter is rejected. */
export function queryParams(request: Request): Record<string, string> {
  const entries = [...new URL(request.url).searchParams];
  const params = Object.fromEntries(entries);
  if (Object.keys(params).length !== entries.length) throw new ApiError("invalid_request");
  return params;
}

/** Parses a JSON body; an empty body counts as {}. */
export async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError("invalid_request");
  }
}
