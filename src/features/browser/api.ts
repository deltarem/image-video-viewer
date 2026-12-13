// Client-side API helpers. Errors carry the stable code from spec 8.
import { ERRORS, isErrorCode, type ErrorCode } from "@/shared/errors";
import { isOutdated } from "./openRoot";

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

/**
 * A root that another tab has replaced answers 404 or 409 to everything. That is reported as
 * "root_changed", which shows the banner and no error (spec 9.8).
 */
async function explain(err: unknown): Promise<unknown> {
  const missing = err instanceof ClientApiError && (err.status === 404 || err.status === 409);
  return missing && (await isOutdated()) ? new ClientApiError(409, "root_changed") : err;
}

export const isRootChanged = (err: unknown) =>
  err instanceof ClientApiError && err.code === "root_changed";

export async function apiGet<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, cache: "no-store", credentials: "same-origin" });
  try {
    return await parse<T>(res);
  } catch (err) {
    throw await explain(err);
  }
}

export const apiPost = <T>(url: string, csrfToken: string, body: unknown = {}) =>
  apiSend<T>("POST", url, csrfToken, body);

export async function apiSend<T>(
  method: "POST" | "PUT" | "DELETE",
  url: string,
  csrfToken: string,
  body: unknown,
): Promise<T> {
  const res = await fetch(url, {
    method,
    cache: "no-store",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(body),
  });
  try {
    return await parse<T>(res);
  } catch (err) {
    throw await explain(err);
  }
}

export function errorMessage(err: unknown): string {
  return err instanceof ClientApiError ? err.message : ERRORS.internal_error.message;
}
