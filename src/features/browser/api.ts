// Client-side API helpers. Errors carry the stable code from spec 8.
import { ERRORS, isErrorCode, type ErrorCode } from "@/shared/errors";

export class ClientApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    readonly detail: Record<string, unknown> = {},
  ) {
    super(ERRORS[code].message);
  }
}

async function parse<T>(res: Response): Promise<T> {
  if (res.status === 204) return null as T;
  if (res.ok) return (await res.json()) as T;
  let body: { error?: Record<string, unknown> } | null = null;
  try {
    body = (await res.json()) as { error?: Record<string, unknown> };
  } catch {
    // not JSON
  }
  const code = isErrorCode(body?.error?.code) ? body.error.code : "internal_error";
  throw new ClientApiError(res.status, code, body?.error ?? {});
}

export async function apiGet<T>(url: string, signal?: AbortSignal): Promise<T> {
  return parse<T>(await fetch(url, { signal, cache: "no-store", credentials: "same-origin" }));
}

export const apiPost = <T>(url: string, csrfToken: string, body: unknown = {}) =>
  apiSend<T>("POST", url, csrfToken, body);

export async function apiSend<T>(
  method: "POST" | "PUT",
  url: string,
  csrfToken: string,
  body: unknown,
): Promise<T> {
  return parse<T>(
    await fetch(url, {
      method,
      cache: "no-store",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
      body: JSON.stringify(body),
    }),
  );
}

export function errorMessage(err: unknown): string {
  return err instanceof ClientApiError ? err.message : ERRORS.internal_error.message;
}
