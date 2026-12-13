// Runs before a page is rendered: checks the host and sets the content security policy with a new
// nonce for every request (spec 8.1, 13). Next.js reads the nonce from the request header and puts
// it on its own scripts. API routes do both in src/server/http.
import { NextResponse, type NextRequest } from "next/server";
import { allowedHosts } from "@/server/config";

function contentSecurityPolicy(nonce: string): string {
  // The development server needs eval for React's error messages and injects styles on the fly.
  const dev = process.env.NODE_ENV === "development";
  return [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    dev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function proxy(request: NextRequest): NextResponse {
  // A foreign name that points to this PC must not get anything from the app (DNS rebinding).
  if (!allowedHosts().includes((request.headers.get("host") ?? "").toLowerCase()))
    return new NextResponse("This address is not allowed.", { status: 403 });

  const policy = contentSecurityPolicy(Buffer.from(crypto.randomUUID()).toString("base64"));
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  matcher: "/((?!api/|_next/static/|_next/image|icon\\.svg).*)",
};
