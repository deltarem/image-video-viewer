"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { StatusResponse } from "@/shared/api";
import { apiGet } from "./api";
import styles from "./ScanStatus.module.css";
import { formatCount, items, SKIP_REASON_TEXT } from "./text";
import { Spinner } from "../ui/controls";

export const statusKey = (rootId: string, generation: number) =>
  ["status", rootId, generation] as const;

/** Until something is found the grid is empty, so look for the first items more often (target P1). */
const FIRST_ITEMS_MS = 200;

/** Polls scan status every second while scanning (spec 8.3, 9.8). */
export function useScanStatus(rootId: string, generation: number) {
  return useQuery({
    queryKey: statusKey(rootId, generation),
    queryFn: ({ signal }) => apiGet<StatusResponse>(`/api/roots/${rootId}/status`, signal),
    refetchInterval: ({ state: { data } }) => {
      if (data && data.status !== "scanning") return false;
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

  useEffect(() => {
    if (!detailsOpen) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e instanceof MouseEvent && popRef.current?.contains(e.target as Node)) return;
      setDetailsOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [detailsOpen]);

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
