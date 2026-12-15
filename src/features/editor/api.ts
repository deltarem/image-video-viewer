// The editor's requests (spec 18.9).
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { SessionResponse } from "@/shared/api";
import type {
  CheckResponse,
  DestinationResponse,
  EstimateResponse,
  ExportCreated,
  ExportStatus,
  KeyframeResponse,
} from "@/shared/editing/api";
import type { CutMode, ExportFormat } from "@/shared/editing/formats";
import type { Project } from "@/shared/editing/project";
import { apiGet, apiPost, apiSend } from "../browser/api";

/** Typing in a field waits this long before the figures are asked for again. */
const SETTLE_MS = 300;
/** The export dialog reads the progress this often (spec 18.6). */
export const STATUS_MS = 500;

export const useCsrfToken = () =>
  useQueryClient().getQueryData<SessionResponse>(["session"])?.csrfToken ?? "";

export type ExportRequest = {
  project: Project;
  format: ExportFormat;
  cutMode: CutMode;
  destinationId?: string;
  name: string;
};

export const chooseFolder = (csrf: string, mediaId: string, startAt?: string) =>
  apiPost<DestinationResponse | null>("/api/exports/destination", csrf, { mediaId, startAt });

export const checkName = (
  csrf: string,
  body: { mediaId: string; format: ExportFormat; destinationId?: string; name?: string },
) => apiPost<CheckResponse>("/api/exports/check", csrf, body);

export const startExport = (csrf: string, body: ExportRequest) =>
  apiPost<ExportCreated>("/api/exports", csrf, body);

export const readExport = (exportId: string) => apiGet<ExportStatus>(`/api/exports/${exportId}`);

export const cancelExport = (csrf: string, exportId: string) =>
  apiSend<null>("DELETE", `/api/exports/${exportId}`, csrf, {});

export const keyframeNear = (mediaId: string, ms: number, signal?: AbortSignal) =>
  apiGet<KeyframeResponse>(`/api/media/${mediaId}/keyframe?near=${Math.round(ms)}`, signal);

/** A value that follows another once it has stopped changing for a moment. */
export function useSettled<T>(value: T, ms = SETTLE_MS): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** The figures of spec 18.5 for the edits as they are. The last answer stays while the next comes. */
export function useEstimate(project: Project, format: ExportFormat, cutMode: CutMode) {
  const csrf = useCsrfToken();
  const body = useSettled(JSON.stringify({ project, format, cutMode }));
  return useQuery({
    queryKey: ["estimate", body],
    queryFn: () => apiPost<EstimateResponse>("/api/exports/estimate", csrf, JSON.parse(body)),
    enabled: csrf !== "",
    placeholderData: keepPreviousData,
    staleTime: Infinity,
  });
}
