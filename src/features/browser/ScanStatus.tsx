"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { StatusResponse } from "@/shared/api";
import { useDismiss } from "../ui/useDismiss";
import { apiGet, ClientApiError } from "./api";
import { heardOfRoot } from "./openRoot";
import styles from "./ScanStatus.module.css";
import { formatCount, items, SKIP_REASON_TEXT } from "./text";
import { Spinner } from "../ui/controls";

export const statusKey = (rootId: string, generation: number) =>
  ["status", rootId, generation] as const;

/** Until something is found the grid is empty, so look for the first items more often (target P1). */
const FIRST_ITEMS_MS = 200;
/** After the scan: a root changed in another tab, a drive that is gone, a worker that stopped. */
const IDLE_MS = 5000;

/** Polls scan status every second while scanning and every 5 s after that (spec 8.3, 9.8). */
export function useScanStatus(rootId: string, generation: number, enabled: boolean) {
  return useQuery({
    queryKey: statusKey(rootId, generation),
    enabled,
    queryFn: async ({ signal }) => {
      const status = await apiGet<StatusResponse>(`/api/roots/${rootId}/status`, signal);
      heardOfRoot(status.sessionActiveRootId, status.sessionActiveGeneration);
      // The counts of a newer generation don't belong to the list on screen.
      if (status.generation !== generation) throw new ClientApiError(409, "root_changed");
      return status;
    },
    // Timers rest while the tab is hidden, so look again as soon as it is shown.
    refetchOnWindowFocus: "always",
    refetchInterval: ({ state: { data } }) => {
      // Sorting by date may be waiting for the last dates.
      if (data?.status === "complete" && data.datesState === "pending") return 1000;
      if (data && data.status !== "scanning") return IDLE_MS;
      const started = data && data.discoveredCount > 0;
      return started ? 1000 : FIRST_ITEMS_MS;
    },
  });
}

/** Status text (spec 9.2) with the skipped-items Details popover (brand 8.5). */
export function ScanStatus({ status }: { status: StatusResponse | undefined }) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [justDone, setJustDone] = useState(false);
  const previous = useRef<string | undefined>(undefined);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const was = previous.current;
    previous.current = status?.status;
    if (was === "scanning" && status?.status === "complete") {
      setJustDone(true);
      const t = setTimeout(() => setJustDone(false), 3000);
      return () => clearTimeout(t);
    }
  }, [status?.status]);

  useDismiss(detailsOpen, popRef, () => setDetailsOpen(false));

  if (!status) return <span className={styles.status} />;

  if (status.status === "failed") {
    return (
      <span className={`${styles.status} ${styles.failed}`} role="status">
        Scan stopped: the folder is no longer available
      </span>
    );
  }

  const scanning = status.status === "scanning";
  const parts = [
    scanning ? `Scanning · ${items(status.discoveredCount)} found` : items(status.discoveredCount),
  ];
  if (status.onlineOnlyCount > 0) parts.push(`${formatCount(status.onlineOnlyCount)} online only`);
  const skipped = status.skipped.count;
  if (skipped > 0) parts.push(`${formatCount(skipped)} skipped`);

  return (
    <span className={styles.status}>
      {scanning ? <Spinner /> : null}
      {justDone ? <span className={styles.done} aria-hidden="true" /> : null}
      {/* Not a live region: it changes every second while scanning. */}
      <span>{parts.join(" · ")}</span>
      {skipped > 0 ? (
        <span className={styles.details} ref={popRef}>
          <button
            type="button"
            className={styles.detailsButton}
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((v) => !v)}
          >
            Details
          </button>
          {detailsOpen ? (
            <div className={styles.popover} role="dialog" aria-label="Skipped items">
              <p className={styles.popTitle}>Skipped {items(skipped)}</p>
              <ul className={styles.list}>
                {status.skipped.entries.map((e) => (
                  <li key={`${e.entryKind}:${e.relativePath}`} className={styles.entry}>
                    <span className={styles.path}>{e.relativePath || "(root)"}</span>
                    <span className={styles.reason}>{SKIP_REASON_TEXT[e.reason]}</span>
                  </li>
                ))}
              </ul>
              {skipped > status.skipped.entries.length ? (
                <p className={styles.more}>
                  and {formatCount(skipped - status.skipped.entries.length)} more
                </p>
              ) : null}
            </div>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
