// JSON responses with the security headers from spec 8.1.
import { ERRORS, type ErrorCode } from "@/shared/errors";

export const SECURITY_HEADERS: Record<string, string> = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  // Another web server on this PC counts as the same site, so the cookie alone would not stop its
  // pages from showing previews. This does.
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy":
    "default-src 'none'; frame-ancestors 'none'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self'",
};

export function withSecurityHeaders(res: Response): Response {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!res.headers.has(k)) res.headers.set(k, v);
  }
  return res;
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return withSecurityHeaders(Response.json(body, { status, headers }));
}

export function empty(status: number): Response {
  return withSecurityHeaders(new Response(null, { status }));
}

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export function errorResponse(code: ErrorCode, extra: Record<string, unknown> = {}): Response {
  const { status, message } = ERRORS[code];
  return json({ error: { code, message, ...extra } }, status);
}
