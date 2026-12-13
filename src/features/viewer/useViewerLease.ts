"use client";

// Tells the server that the viewer is open, so background previews wait (spec 10.2).
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { SessionResponse } from "@/shared/api";
import { apiSend } from "../browser/api";

const RENEW_MS = 10_000;

export function useViewerLease(): void {
  const csrfToken = useQueryClient().getQueryData<SessionResponse>(["session"])?.csrfToken;
  useEffect(() => {
    if (!csrfToken) return;
    // Only a hint: the lease runs out by itself, so a failure changes nothing here.
    const put = (open: boolean) =>
      void apiSend("PUT", "/api/session/viewer", csrfToken, { open }).catch(() => {});
    put(true);
    const timer = setInterval(() => put(true), RENEW_MS);
    return () => {
      clearInterval(timer);
      put(false);
    };
  }, [csrfToken]);
}
