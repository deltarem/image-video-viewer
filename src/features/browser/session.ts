"use client";

import { useQuery } from "@tanstack/react-query";
import type { SessionResponse } from "@/shared/api";
import { apiGet } from "./api";

export const sessionQuery = {
  queryKey: ["session"] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) => apiGet<SessionResponse>("/api/session", signal),
  staleTime: Infinity,
};

export const useSession = () => useQuery(sessionQuery);
