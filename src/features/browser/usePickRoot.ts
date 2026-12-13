"use client";

import { useMutation } from "@tanstack/react-query";
import type { ActiveRoot, PickRequest } from "@/shared/api";
import { apiPost, ClientApiError } from "./api";
import { markPickClicked, markPicked } from "./perf";

/**
 * Opens the folder picker (spec 5.1). Resolves to the new root, or null when the user cancels.
 * Errors are ClientApiErrors with the spec 5.3 codes.
 */
export function usePickRoot(csrfToken: string | undefined, onPicked: (root: ActiveRoot) => void) {
  const mutation = useMutation({
    mutationFn: (body: PickRequest) => {
      markPickClicked();
      return apiPost<ActiveRoot | null>("/api/roots/pick", csrfToken ?? "", body);
    },
    onSuccess: (root) => {
      if (!root) return;
      markPicked();
      onPicked(root);
    },
  });
  // Network failures (fetch TypeError) show the generic message.
  const error = mutation.error
    ? mutation.error instanceof ClientApiError
      ? mutation.error
      : new ClientApiError(500, "internal_error")
    : null;
  return {
    pick: () => mutation.mutate({}),
    retry: () => mutation.mutate({ startAt: "lastFailed" }),
    dismiss: () => mutation.reset(),
    waiting: mutation.isPending,
    error,
  };
}

export type PickRootState = ReturnType<typeof usePickRoot>;

/** Retry makes sense when the folder might come back (spec 5.3). */
export function canRetry(err: ClientApiError): boolean {
  return err.code === "root_unreadable" || err.code === "root_not_found";
}
